use stimsim_solver::analysis::{
    node_values_in_tissue, sample_points_in_tissue, sample_points_in_tissue_full, select_electrode_faces_weighted, ElectrodeSelectionSpec, SpatialGrid,
};
use stimsim_solver::binio::StimsimBin;
use stimsim_solver::fem::{assemble, extract_boundary_faces, face_area_normal, solve};
use stimsim_solver::{Electrode, ElectrodeBc};
use std::time::Instant;

#[derive(serde::Deserialize)]
struct Manifest {
    landmarks: Vec<Landmark>,
    rois: Vec<Roi>,
}
#[derive(serde::Deserialize)]
struct Landmark {
    name: String,
    xyz: [f64; 3],
    normal: [f64; 3],
}
#[derive(serde::Deserialize)]
struct Roi {
    key: String,
    id: u16,
}

fn spec(lm: &Landmark, shape: &str, d: Option<f64>, w: Option<f64>, h: Option<f64>) -> ElectrodeSelectionSpec {
    ElectrodeSelectionSpec {
        center: lm.xyz,
        normal: lm.normal,
        shape: shape.into(),
        d_mm: d,
        w_mm: w,
        h_mm: h,
        rot_deg: 0.0,
        tissue_id: None,
        tissue_ids: Some(vec![1, 7]),
        mask: None,
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    let bin_path = args.get(1).map(String::as_str).unwrap_or("../web/public/assets/head-v1.2.bin");
    let manifest_path = args.get(2).map(String::as_str).unwrap_or("../web/public/assets/model-head.json");
    let out_path = args.get(3).map(String::as_str).unwrap_or("../data/work/head_f3cz.json");
    let bin = StimsimBin::open(bin_path)?;
    let mesh = bin.mesh()?;
    let manifest: Manifest = serde_json::from_str(&std::fs::read_to_string(manifest_path)?)?;
    let lm = |n: &str| manifest.landmarks.iter().find(|x| x.name == n).unwrap();
    let t0 = Instant::now();
    let stiffness = assemble(&mesh)?;
    let assemble_s = t0.elapsed().as_secs_f64();
    let boundary = extract_boundary_faces(&mesh);
    let f3p = select_electrode_faces_weighted(&mesh, &boundary, &spec(lm("F3"), "circle", Some(20.0), None, None))?;
    let czp = select_electrode_faces_weighted(&mesh, &boundary, &spec(lm("Cz"), "rect", None, Some(25.0), Some(50.0)))?;
    let f3: Vec<u32> = f3p.iter().map(|x| x.0).collect();
    let f3w: Vec<f64> = f3p.iter().map(|x| x.1).collect();
    let cz: Vec<u32> = czp.iter().map(|x| x.0).collect();
    let czw: Vec<f64> = czp.iter().map(|x| x.1).collect();
    let shp = select_electrode_faces_weighted(&mesh, &boundary, &spec(lm("shoulder_R"), "circle", Some(20.0), None, None))?;
    let sh_faces = shp.len();
    let sh_area = shp.iter().map(|&(fi,w)| face_area_normal(&mesh, &boundary[fi as usize]).0 * w).sum::<f64>() * 1e6;
    let measure = |name: &str, shape: &str, d: Option<f64>, w: Option<f64>, h: Option<f64>| -> Result<(usize, f64), Box<dyn std::error::Error>> {
        let pairs = select_electrode_faces_weighted(&mesh, &boundary, &spec(lm(name), shape, d, w, h))?;
        let area = pairs.iter().map(|&(fi, ww)| face_area_normal(&mesh, &boundary[fi as usize]).0 * ww).sum::<f64>() * 1e6;
        Ok((pairs.len(), area))
    };
    let (_, fp2_32_area) = measure("Fp2", "circle", Some(32.0), None, None)?;
    let (_, shoulder_50_area) = measure("shoulder_R", "rect", None, Some(50.0), Some(50.0))?;
    let f3_area = f3.iter().zip(&f3w).map(|(&fi,w)| face_area_normal(&mesh, &boundary[fi as usize]).0 * w).sum::<f64>() * 1e6;
    let cz_area = cz.iter().zip(&czw).map(|(&fi,w)| face_area_normal(&mesh, &boundary[fi as usize]).0 * w).sum::<f64>() * 1e6;
    let electrodes = vec![
        Electrode { faces: f3.clone(), weights: Some(f3w.clone()), current_a: 1e-3, bc: ElectrodeBc::Cem { z_ohm_m2: 0.003 } },
        Electrode { faces: cz.clone(), weights: Some(czw.clone()), current_a: -1e-3, bc: ElectrodeBc::Cem { z_ohm_m2: 0.003 } },
    ];
    let t0 = Instant::now();
    let sol = solve(&mesh, &stiffness, &boundary, &electrodes, 1e-8, 50_000)?;
    let solve_s = t0.elapsed().as_secs_f64();
    let vals = node_values_in_tissue(&mesh, &sol, 4);
    let mut es: Vec<f32> = vals.chunks_exact(3).map(|x| x[0]).filter(|x| x.is_finite()).collect();
    es.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let pct = |p: f64| es[((es.len() - 1) as f64 * p).round() as usize];
    let dlpfc_id = manifest.rois.iter().find(|r| r.key == "dlpfc_L").map(|r| r.id).unwrap_or(1);
    let tet_roi = bin.u16_array("tet_roi")?;
    let mut in_roi = vec![false; mesh.nodes.len()];
    for (ti, tet) in mesh.tets.iter().enumerate() {
        if tet_roi[ti] == dlpfc_id {
            for &vi in tet { in_roi[vi as usize] = true; }
        }
    }
    let mut sum = 0.0;
    let mut cnt = 0usize;
    for (vi, yes) in in_roi.iter().enumerate() {
        if *yes && vals[vi * 3].is_finite() {
            sum += vals[vi * 3] as f64;
            cnt += 1;
        }
    }

    let mut dlpfc_surface = serde_json::json!(null);
    // Cortex samples one millimetre inward, packed as [tissue, phi, |E|, |J|, E_n] f32.
    if let (Ok(verts), Ok(normals)) = (bin.f32_array("cortex_verts_raw"), bin.f32_array("cortex_normals")) {
        let xyz: Vec<f64> = verts.iter().map(|v| *v as f64).collect();
        let normals64: Vec<f64> = normals.iter().map(|x| *x as f64).collect();
        let grid = SpatialGrid::new(&mesh);
        let samples = sample_points_in_tissue(&mesh, &grid, &sol, &xyz, &normals64, 4, &[1.0, 0.5, 1.5, 2.0, 3.0], 4.0);
        let mut bytes = Vec::with_capacity(samples.len() * 4);
        for x in &samples { bytes.extend_from_slice(&x.to_le_bytes()); }
        let sample_path = std::path::Path::new(out_path).with_file_name("head_f3cz_cortex_samples.bin");
        std::fs::write(sample_path, bytes)?;
        if let Ok(croi) = bin.u16_array("cortex_roi") {
            let mut em_sum = 0.0; let mut en_sum = 0.0; let mut pos = 0usize; let mut cnt = 0usize;
            for (i, &rid) in croi.iter().enumerate() {
                if rid == dlpfc_id && samples[i * 5 + 2].is_finite() {
                    em_sum += samples[i * 5 + 2] as f64;
                    en_sum += samples[i * 5 + 4] as f64;
                    if samples[i * 5 + 4] > 0.0 { pos += 1; }
                    cnt += 1;
                }
            }
            if cnt > 0 {
                dlpfc_surface = serde_json::json!({"vertices":cnt,"abs_e_mean":em_sum/cnt as f64,"e_normal_mean":en_sum/cnt as f64,"anodic_percent":100.0*pos as f64/cnt as f64});
            }
        }
        let full = sample_points_in_tissue_full(&mesh, &grid, &sol, &xyz, &normals64, 4, &[1.0, 0.5, 1.5, 2.0, 3.0], 4.0);
        let mut ebytes = Vec::with_capacity((xyz.len() / 3) * 3 * 4);
        for i in 0..(xyz.len() / 3) {
            for k in 0..3 {
                ebytes.extend_from_slice(&full[i * 8 + 5 + k].to_le_bytes());
            }
        }
        let epath = std::path::Path::new(out_path).with_file_name("head_f3cz_cortex_evec.bin");
        std::fs::write(epath, ebytes)?;
    }

    let out = serde_json::json!({
        "bin": bin_path,
        "montage": "F3 circle Ø20 sponge -> Cz rect 25x50 rot0 sponge, 1 mA",
        "n_nodes": mesh.nodes.len(),
        "n_tets": mesh.tets.len(),
        "assemble_seconds": assemble_s,
        "solve_seconds": solve_s,
        "iterations": sol.iterations,
        "residual": sol.residual,
        "faces": {"F3": f3.len(), "Cz": cz.len()},
        "contact_area_mm2": {"F3": f3_area, "Cz": cz_area, "shoulder_R": sh_area, "Fp2_32": fp2_32_area, "shoulder_R_50x50": shoulder_50_area},
        "shoulder_R_faces": sh_faces,
        "gm_e_vpm": {"p50": pct(0.50), "p95": pct(0.95), "p99": pct(0.99), "max": es.last().copied().unwrap_or(f32::NAN)},
        "mean_e_dlpfc_L_vpm": if cnt > 0 { sum / cnt as f64 } else { f64::NAN },
        "dlpfc_surface": dlpfc_surface,
        "cortex_samples_bin": "data/work/head_f3cz_cortex_samples.bin",
    });
    if let Some(parent) = std::path::Path::new(out_path).parent() { std::fs::create_dir_all(parent)?; }
    std::fs::write(out_path, serde_json::to_string_pretty(&out)?)?;
    println!("{}", serde_json::to_string_pretty(&out)?);
    Ok(())
}
