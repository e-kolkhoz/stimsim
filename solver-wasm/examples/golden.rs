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
struct Manifest { mesh: String, landmarks: Vec<Lm>, rois: Vec<Roi> }
#[derive(Deserialize)]
struct Lm { name: String, xyz: [f64;3], normal: [f64;3] }
#[derive(Deserialize)]
struct Roi { key: String, id: u16, group: String }

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mode = std::env::args().nth(1).unwrap_or_else(|| "check".into());
    if mode != "check" && mode != "generate" { return Err("expected check or generate".into()); }
    let assets = std::path::Path::new("../web/public/assets");
    let manifest: Manifest = serde_json::from_str(&std::fs::read_to_string(assets.join("model-head.json"))?)?;
    let bin = StimsimBin::open(assets.join(manifest.mesh))?;
    let mesh = bin.mesh()?;
    let presets: Vec<Preset> = serde_json::from_str(&std::fs::read_to_string(assets.join("presets.json"))?)?;
    let tet_roi = bin.u16_array("tet_roi")?;
    let functional = bin.u16_array("tet_functional")?;
    let stiffness = assemble(&mesh)?;
    let boundary = extract_boundary_faces(&mesh);
    let outdir = std::path::PathBuf::from(std::env::args().nth(2).unwrap_or_else(|| "tests/golden".into()));
    if mode == "generate" { std::fs::create_dir_all(&outdir)?; }
    let mut failures = 0;
    for p in presets {
        let mut electrodes = Vec::new();
        for (i, e) in p.montage.electrodes.iter().enumerate() {
            let lm = manifest.landmarks.iter().find(|x| x.name == e.landmark).unwrap();
            let spec = ElectrodeSelectionSpec { center: lm.xyz, normal: lm.normal, shape: e.shape.clone(), d_mm: e.d_mm, w_mm: e.w_mm, h_mm: e.h_mm, rot_deg: e.rot_deg, tissue_id: None, tissue_ids: Some(vec![1,7]), mask: None };
            let pairs = select_electrode_faces_weighted(&mesh, &boundary, &spec)?;
            let z = if e.contact == "gel" { 0.03 } else { 0.003 };
            electrodes.push(Electrode { faces: pairs.iter().map(|x| x.0).collect(), weights: Some(pairs.iter().map(|x| x.1).collect()), current_a: if i == 0 { 1e-3 } else { -1e-3 }, bc: ElectrodeBc::Cem { z_ohm_m2: z } });
        }
        let sol = solve(&mesh, &stiffness, &boundary, &electrodes, 1e-8, 50_000)?;
        let e_mag: Vec<f64> = sol.e_tet.iter().map(|e| (e[0]*e[0]+e[1]*e[1]+e[2]*e[2]).sqrt()).collect();
        let mut table = HashMap::new();
        for r in &manifest.rois {
            let ids = if r.group == "functional" { &functional } else { &tet_roi };
            let mask: Vec<bool> = ids.iter().map(|&x| x == r.id).collect();
            let st = roi_stats(&mesh, &e_mag, &mask);
            let values = [st.mean, st.p95, st.p99, st.max];
            if !values.iter().all(|v| v.is_finite()) || !mask.contains(&true) {
                return Err(format!("invalid ROI: {}", r.key).into());
            }
            table.insert(r.key.clone(), values);
        }
        let doc = serde_json::json!({"preset":p.id,"basis_current_ma":1,"iterations":sol.iterations,"residual":sol.residual,"roi_e":table});
        let path = outdir.join(format!("{}.json", p.id));
        if mode == "check" {
            let old: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&path)?)?;
            if old["roi_e"].as_object().map(|t| t.len()) != Some(table.len()) {
                return Err(format!("ROI count changed for {}", p.id).into());
            }
            let mut maxdiff = 0.0f64;
            for (k, v) in &table {
                for j in 0..4 {
                    let a = v[j]; let b = old["roi_e"][k][j].as_f64().ok_or_else(|| format!("missing ROI: {k}"))?;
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
