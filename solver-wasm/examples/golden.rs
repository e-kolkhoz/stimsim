use stimsim_solver::analysis::{select_electrode_faces_weighted, ElectrodeSelectionSpec};
use stimsim_solver::binio::StimsimBin;
use stimsim_solver::fem::{assemble, extract_boundary_faces, roi_stats, solve};
use stimsim_solver::{Electrode, ElectrodeBc};
use serde::Deserialize;
use std::collections::HashMap;

#[derive(Deserialize, Clone)]
struct Preset { id: String, montage: Montage }
#[derive(Deserialize, Clone)]
struct Montage { electrodes: [Elec; 2] }
#[derive(Deserialize, Clone)]
struct Elec { landmark: String, shape: String, d_mm: Option<f64>, w_mm: Option<f64>, h_mm: Option<f64>, rot_deg: f64, contact: String }
#[derive(Deserialize)]
struct Manifest { landmarks: Vec<Lm>, rois: Vec<Roi> }
#[derive(Deserialize)]
struct Lm { name: String, xyz: [f64;3], normal: [f64;3] }
#[derive(Deserialize)]
struct Roi { key: String, id: u16 }

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mode = std::env::args().nth(1).unwrap_or_else(|| "generate".into());
    let root = std::path::PathBuf::from("..");
    let bin = StimsimBin::open(root.join("web/public/assets/head-v1.1.bin"))?;
    let mesh = bin.mesh()?;
    let manifest: Manifest = serde_json::from_str(&std::fs::read_to_string(root.join("web/public/assets/model-head.json"))?)?;
    let presets: Vec<Preset> = serde_json::from_str(&std::fs::read_to_string(root.join("web/public/assets/presets.json"))?)?;
    let tet_roi = bin.u16_array("tet_roi")?;
    let stiffness = assemble(&mesh)?;
    let boundary = extract_boundary_faces(&mesh);
    let outdir = std::path::Path::new("tests/golden");
    std::fs::create_dir_all(outdir)?;
    let mut failures = 0;
    for p in presets {
        let mut electrodes = Vec::new();
        for (i, e) in p.montage.electrodes.iter().enumerate() {
            let lm = manifest.landmarks.iter().find(|x| x.name == e.landmark).unwrap();
            let spec = ElectrodeSelectionSpec { center: lm.xyz, normal: lm.normal, shape: e.shape.clone(), d_mm: e.d_mm, w_mm: e.w_mm, h_mm: e.h_mm, rot_deg: e.rot_deg, tissue_id: None, tissue_ids: Some(vec![1,7]) };
            let pairs = select_electrode_faces_weighted(&mesh, &boundary, &spec)?;
            let z = if e.contact == "gel" { 0.03 } else { 0.003 };
            electrodes.push(Electrode { faces: pairs.iter().map(|x| x.0).collect(), weights: Some(pairs.iter().map(|x| x.1).collect()), current_a: if i == 0 { 1e-3 } else { -1e-3 }, bc: ElectrodeBc::Cem { z_ohm_m2: z } });
        }
        let sol = solve(&mesh, &stiffness, &boundary, &electrodes, 1e-8, 50_000)?;
        let e_mag: Vec<f64> = sol.e_tet.iter().map(|e| (e[0]*e[0]+e[1]*e[1]+e[2]*e[2]).sqrt()).collect();
        let mut table = HashMap::new();
        for r in &manifest.rois {
            let mask: Vec<bool> = tet_roi.iter().map(|&x| x == r.id).collect();
            let st = roi_stats(&mesh, &e_mag, &mask);
            table.insert(r.key.clone(), [st.mean, st.p95, st.p99, st.max]);
        }
        let doc = serde_json::json!({"preset":p.id,"basis_current_ma":1,"iterations":sol.iterations,"residual":sol.residual,"roi_e":table});
        let path = outdir.join(format!("{}.json", p.id));
        if mode == "check" {
            let old: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&path)?)?;
            let mut maxdiff = 0.0f64;
            for (k, v) in &table {
                for j in 0..4 {
                    let a = v[j]; let b = old["roi_e"][k][j].as_f64().unwrap();
                    maxdiff = maxdiff.max((a-b).abs()/(b.abs()+1e-30));
                }
            }
            println!("{} maxreldiff {:.3e}", p.id, maxdiff);
            if maxdiff > 1e-6 { failures += 1; }
        } else {
            std::fs::write(&path, serde_json::to_string_pretty(&doc)?)?;
            println!("generated {}", path.display());
        }
    }
    if failures > 0 { std::process::exit(1); }
    Ok(())
}
