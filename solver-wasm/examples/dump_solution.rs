use serde_json::json;
use std::fs;
use stimsim_solver::binio::StimsimBin;
use stimsim_solver::fem::{assemble, extract_boundary_faces, face_area_normal, solve};
use stimsim_solver::{Electrode, ElectrodeBc};

fn cap_faces(
    mesh: &stimsim_solver::Mesh,
    faces: &[stimsim_solver::BoundaryFace],
    north: bool,
    alpha_deg: f64,
) -> Vec<u32> {
    let cosa = alpha_deg.to_radians().cos();
    let mut out = Vec::new();
    for (i, f) in faces.iter().enumerate() {
        let mut c = [0.0; 3];
        for &v in &f.nodes {
            for k in 0..3 {
                c[k] += mesh.nodes[v as usize][k] / 3.0;
            }
        }
        let r = (c[0] * c[0] + c[1] * c[1] + c[2] * c[2]).sqrt();
        let z = c[2] / r;
        if (north && z >= cosa) || (!north && z <= -cosa) {
            out.push(i as u32);
        }
    }
    out
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mesh_path = args
        .get(1)
        .map(String::as_str)
        .unwrap_or("tests/data/homogeneous_sphere.bin");
    let outdir = args
        .get(2)
        .map(String::as_str)
        .unwrap_or("../build/scipy_compare");
    fs::create_dir_all(outdir).unwrap();
    let bin = StimsimBin::open(mesh_path).unwrap();
    let mesh = bin.mesh().unwrap();
    let stiffness = assemble(&mesh).unwrap();
    let boundary = extract_boundary_faces(&mesh);
    let anode = cap_faces(&mesh, &boundary, true, 10.0);
    let cathode = cap_faces(&mesh, &boundary, false, 10.0);
    assert!(!anode.is_empty() && !cathode.is_empty());
    let electrodes = vec![
        Electrode {
            faces: anode,
            weights: None,
            current_a: 1e-3,
            bc: ElectrodeBc::NeumannUniform,
        },
        Electrode {
            faces: cathode,
            weights: None,
            current_a: -1e-3,
            bc: ElectrodeBc::NeumannUniform,
        },
    ];
    let sol = solve(&mesh, &stiffness, &boundary, &electrodes, 1e-8, 20_000).unwrap();
    let mut bytes = Vec::with_capacity(sol.phi.len() * 8);
    for x in &sol.phi {
        bytes.extend_from_slice(&x.to_le_bytes());
    }
    fs::write(format!("{outdir}/phi_rust.bin"), bytes).unwrap();
    let desc: Vec<_> = electrodes
        .iter()
        .map(|el| {
            let tris: Vec<_> = el
                .faces
                .iter()
                .map(|&fi| boundary[fi as usize].nodes)
                .collect();
            json!({"current_a": el.current_a, "bc": "NeumannUniform", "triangles": tris})
        })
        .collect();
    let areas: Vec<_> = electrodes
        .iter()
        .map(|el| {
            el.faces
                .iter()
                .map(|&fi| face_area_normal(&mesh, &boundary[fi as usize]).0)
                .sum::<f64>()
        })
        .collect();
    let meta = json!({
        "mesh": mesh_path,
        "electrodes": desc,
        "areas_m2": areas,
        "iterations": sol.iterations,
        "residual": sol.residual,
    });
    fs::write(
        format!("{outdir}/solution_meta.json"),
        serde_json::to_string_pretty(&meta).unwrap(),
    )
    .unwrap();
    println!(
        "nodes={} tets={} iterations={} residual={:.3e}",
        mesh.nodes.len(),
        mesh.tets.len(),
        sol.iterations,
        sol.residual
    );
}
