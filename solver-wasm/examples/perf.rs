use std::time::Instant;
use stimsim_solver::binio::StimsimBin;
use stimsim_solver::fem::{assemble, extract_boundary_faces, solve};
use stimsim_solver::{Electrode, ElectrodeBc};

fn cap_faces(
    mesh: &stimsim_solver::Mesh,
    faces: &[stimsim_solver::BoundaryFace],
    north: bool,
    alpha_deg: f64,
) -> Vec<u32> {
    let cosa = alpha_deg.to_radians().cos();
    faces
        .iter()
        .enumerate()
        .filter_map(|(i, f)| {
            let mut c = [0.0; 3];
            for &v in &f.nodes {
                for k in 0..3 {
                    c[k] += mesh.nodes[v as usize][k] / 3.0;
                }
            }
            let z = c[2] / (c[0] * c[0] + c[1] * c[1] + c[2] * c[2]).sqrt();
            ((north && z >= cosa) || (!north && z <= -cosa)).then_some(i as u32)
        })
        .collect()
}

fn main() {
    let path = std::env::args()
        .nth(1)
        .unwrap_or_else(|| "tests/data/layered_sphere.bin".into());
    let bin = StimsimBin::open(&path).unwrap();
    let mesh = bin.mesh().unwrap();
    let t0 = Instant::now();
    let stiffness = assemble(&mesh).unwrap();
    let assemble_s = t0.elapsed().as_secs_f64();
    let boundary = extract_boundary_faces(&mesh);
    let electrodes = vec![
        Electrode {
            faces: cap_faces(&mesh, &boundary, true, 10.0),
            weights: None,
            current_a: 1e-3,
            bc: ElectrodeBc::NeumannUniform,
        },
        Electrode {
            faces: cap_faces(&mesh, &boundary, false, 10.0),
            weights: None,
            current_a: -1e-3,
            bc: ElectrodeBc::NeumannUniform,
        },
    ];
    let t1 = Instant::now();
    let sol = solve(&mesh, &stiffness, &boundary, &electrodes, 1e-8, 50_000).unwrap();
    let solve_s = t1.elapsed().as_secs_f64();
    let cem_electrodes = vec![
        Electrode {
            faces: cap_faces(&mesh, &boundary, true, 10.0),
            weights: None,
            current_a: 1e-3,
            bc: ElectrodeBc::Cem { z_ohm_m2: 0.003 },
        },
        Electrode {
            faces: cap_faces(&mesh, &boundary, false, 10.0),
            weights: None,
            current_a: -1e-3,
            bc: ElectrodeBc::Cem { z_ohm_m2: 0.003 },
        },
    ];
    let t2 = Instant::now();
    let sol_cem = solve(&mesh, &stiffness, &boundary, &cem_electrodes, 1e-8, 50_000).unwrap();
    let solve_cem_s = t2.elapsed().as_secs_f64();
    println!("{{\"nodes\":{},\"tets\":{},\"assemble_s\":{:.6},\"solve_s\":{:.6},\"iterations\":{},\"residual\":{:.6e},\"cem_solve_s\":{:.6},\"cem_iterations\":{},\"cem_residual\":{:.6e}}}",
        mesh.nodes.len(), mesh.tets.len(), assemble_s, solve_s, sol.iterations, sol.residual,
        solve_cem_s, sol_cem.iterations, sol_cem.residual);
}
