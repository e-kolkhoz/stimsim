// Сравнение с SimNIBS: глобальные статистики |E| по GM и в сферах вокруг F3
// для пресета soff2016_tdcs, в тех же единицах и с той же методикой,
// что extract_stats.py по результату SimNIBS на m2m_MNI152.
use stimsim_solver::analysis::{select_electrode_faces_weighted, ElectrodeSelectionSpec};
use stimsim_solver::binio::StimsimBin;
use stimsim_solver::fem::{assemble, extract_boundary_faces, solve};
use stimsim_solver::{Electrode, ElectrodeBc};
use serde::Deserialize;

#[derive(Deserialize)]
struct Manifest { landmarks: Vec<Lm>, tissues: Vec<Tissue> }
#[derive(Deserialize)]
struct Lm { name: String, xyz: [f64; 3], normal: [f64; 3] }
#[derive(Deserialize)]
struct Tissue { id: u8, name: String }

fn pct(sorted: &[f64], q: f64) -> f64 {
    let i = ((sorted.len() - 1) as f64 * q).round() as usize;
    sorted[i.min(sorted.len() - 1)]
}

fn stats(v: &mut Vec<f64>) -> (f64, f64, f64, f64, f64) {
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let mean = v.iter().sum::<f64>() / v.len() as f64;
    (mean, pct(v, 0.5), pct(v, 0.95), pct(v, 0.99), *v.last().unwrap())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let root = std::path::PathBuf::from("..");
    let bin = StimsimBin::open(root.join("web/public/assets/head-v1.2.bin"))?;
    let mesh = bin.mesh()?;
    let manifest: Manifest = serde_json::from_str(&std::fs::read_to_string(root.join("web/public/assets/model-head.json"))?)?;
    let gm_id = manifest.tissues.iter().find(|t| t.name == "gm").unwrap().id;
    let f3 = manifest.landmarks.iter().find(|l| l.name == "F3").unwrap();
    let cz = manifest.landmarks.iter().find(|l| l.name == "Cz").unwrap();
    let stiffness = assemble(&mesh)?;
    let boundary = extract_boundary_faces(&mesh);
    // пресет Soff 2016: F3 круг Ø20 (анод, губка), Cz 25x50 (катод, губка), 1 мА
    let specs = [(f3.xyz, f3.normal, "circle", Some(20.0), None, None), (cz.xyz, cz.normal, "rect", None, Some(25.0), Some(50.0))];
    let mut electrodes = Vec::new();
    for (i, (xyz, n, shape, d, w, h)) in specs.iter().enumerate() {
        let spec = ElectrodeSelectionSpec { center: *xyz, normal: *n, shape: shape.to_string(), d_mm: *d, w_mm: *w, h_mm: *h, rot_deg: 0.0, tissue_id: None, tissue_ids: Some(vec![1, 7]), mask: None };
        let pairs = select_electrode_faces_weighted(&mesh, &boundary, &spec)?;
        electrodes.push(Electrode { faces: pairs.iter().map(|x| x.0).collect(), weights: Some(pairs.iter().map(|x| x.1).collect()), current_a: if i == 0 { 1e-3 } else { -1e-3 }, bc: ElectrodeBc::Cem { z_ohm_m2: 0.003 } });
    }
    let sol = solve(&mesh, &stiffness, &boundary, &electrodes, 1e-8, 50_000)?;
    let e_mag: Vec<f64> = sol.e_tet.iter().map(|e| (e[0] * e[0] + e[1] * e[1] + e[2] * e[2]).sqrt()).collect();
    // центры тетраэдров
    let mut gm_all: Vec<f64> = Vec::new();
    let mut centers: Vec<[f64; 3]> = Vec::new();
    for t in 0..mesh.tets.len() {
        if mesh.tet_tissue[t] != gm_id { continue; }
        let mut c = [0.0; 3];
        for k in 0..4 {
            let n = mesh.tets[t][k] as usize;
            for a in 0..3 { c[a] += mesh.nodes[n][a] / 4.0; }
        }
        centers.push(c);
        gm_all.push(e_mag[t]);
    }
    let (mean, med, p95, p99, max) = &mut stats(&mut gm_all.clone());
    println!("StimSim GM |E| (В/м, 1 мА): n={}", gm_all.len());
    println!("  mean {:.4}  median {:.4}  p95 {:.4}  p99 {:.4}  max {:.4}", mean, med, p95, p99, max);
    for r in [20.0f64, 30.0, 40.0] {
        let mut sel: Vec<f64> = Vec::new();
        for (i, c) in centers.iter().enumerate() {
            let d = ((c[0] - f3.xyz[0]).powi(2) + (c[1] - f3.xyz[1]).powi(2) + (c[2] - f3.xyz[2]).powi(2)).sqrt();
            if d < r { sel.push(gm_all[i]); }
        }
        let (m2, med2, p952, _, _) = stats(&mut sel);
        println!("  GM в радиусе {:.0} мм от F3: n={}, mean {:.4}, median {:.4}, p95 {:.4}", r, sel.len(), m2, med2, p952);
    }
    println!("  iterations {} residual {:.3e}", sol.iterations, sol.residual);
    Ok(())
}
