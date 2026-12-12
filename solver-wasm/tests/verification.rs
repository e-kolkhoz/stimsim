use serde_json::Value;
use std::fs;
use stimsim_solver::binio::StimsimBin;
use stimsim_solver::fem::{
    assemble, electrode_consistent_fluxes, extract_boundary_faces, face_area_normal,
    face_normal_component, solve, tet_gradients,
};
use stimsim_solver::{BoundaryFace, Electrode, ElectrodeBc, Mesh};

fn load_mesh(name: &str) -> Mesh {
    StimsimBin::open(format!("tests/data/{name}"))
        .unwrap()
        .mesh()
        .unwrap()
}

fn cap_faces(mesh: &Mesh, faces: &[BoundaryFace], north: bool, alpha_deg: f64) -> Vec<u32> {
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

fn neumann_caps(mesh: &Mesh, boundary: &[BoundaryFace], alpha_deg: f64) -> Vec<Electrode> {
    vec![
        Electrode {
            faces: cap_faces(mesh, boundary, true, alpha_deg),
            weights: None,
            current_a: 1e-3,
            bc: ElectrodeBc::NeumannUniform,
        },
        Electrode {
            faces: cap_faces(mesh, boundary, false, alpha_deg),
            weights: None,
            current_a: -1e-3,
            bc: ElectrodeBc::NeumannUniform,
        },
    ]
}

fn cem_caps(mesh: &Mesh, boundary: &[BoundaryFace], alpha_deg: f64, z: f64) -> Vec<Electrode> {
    vec![
        Electrode {
            faces: cap_faces(mesh, boundary, true, alpha_deg),
            weights: None,
            current_a: 1e-3,
            bc: ElectrodeBc::Cem { z_ohm_m2: z },
        },
        Electrode {
            faces: cap_faces(mesh, boundary, false, alpha_deg),
            weights: None,
            current_a: -1e-3,
            bc: ElectrodeBc::Cem { z_ohm_m2: z },
        },
    ]
}

fn assert_current_balance(
    stiffness: &stimsim_solver::fem::CsrMatrix,
    sol: &stimsim_solver::Solution,
    boundary: &[BoundaryFace],
    electrodes: &[Electrode],
) {
    let flux = electrode_consistent_fluxes(stiffness, sol, boundary, electrodes);
    for (f, el) in flux.iter().zip(electrodes) {
        let err = (f - el.current_a).abs() / el.current_a.abs();
        println!(
            "current balance: flux={f:.9e} expected={:.9e} rel_err={err:.3e}",
            el.current_a
        );
        assert!(
            err < 1e-3,
            "current balance error {err:.3e}: flux {f}, expected {}",
            el.current_a
        );
    }
}

#[test]
fn test_convergence_symmetry_and_outward_normals() {
    let mesh = load_mesh("homogeneous_sphere.bin");
    let a = assemble(&mesh).unwrap();
    let a_repeat = assemble(&mesh).unwrap();
    assert_eq!(a.row_ptr, a_repeat.row_ptr);
    assert_eq!(a.col_idx, a_repeat.col_idx);
    assert_eq!(
        a.values, a_repeat.values,
        "assembly is not bitwise deterministic"
    );
    let n = mesh.nodes.len();
    let mut state = 0x12345678u64;
    let mut rnd = move || {
        state = state.wrapping_mul(6364136223846793005).wrapping_add(1);
        ((state >> 33) as f64 / (u32::MAX as f64)) - 0.5
    };
    let x: Vec<f64> = (0..n).map(|_| rnd()).collect();
    let y: Vec<f64> = (0..n).map(|_| rnd()).collect();
    let mut ax = vec![0.0; n];
    let mut ay = vec![0.0; n];
    a.matvec(&x, &mut ax);
    a.matvec(&y, &mut ay);
    let lhs: f64 = ax.iter().zip(&y).map(|(u, v)| u * v).sum();
    let rhs: f64 = x.iter().zip(&ay).map(|(u, v)| u * v).sum();
    let scale = lhs.abs().max(rhs.abs()).max(1e-30);
    assert!(
        (lhs - rhs).abs() / scale < 1e-11,
        "matrix asymmetry {}",
        (lhs - rhs).abs() / scale
    );

    let boundary = extract_boundary_faces(&mesh);
    assert!(!boundary.is_empty());
    for f in &boundary {
        let (_, n) = face_area_normal(&mesh, f);
        let mut c = [0.0; 3];
        for &v in &f.nodes {
            for k in 0..3 {
                c[k] += mesh.nodes[v as usize][k] / 3.0;
            }
        }
        let radial = c[0] * n[0] + c[1] * n[1] + c[2] * n[2];
        assert!(radial > 0.0, "boundary face normal is not outward");
    }
    let electrodes = neumann_caps(&mesh, &boundary, 10.0);
    let sol = solve(&mesh, &a, &boundary, &electrodes, 1e-8, 20_000).unwrap();
    let sol_repeat = solve(&mesh, &a, &boundary, &electrodes, 1e-8, 20_000).unwrap();
    assert_eq!(
        sol.phi, sol_repeat.phi,
        "solve is not bitwise deterministic"
    );
    assert!(sol.residual <= 1e-8);
    assert!(sol.iterations < 20_000);
}

#[test]
fn test_current_balance_and_polarity() {
    let mesh = load_mesh("homogeneous_sphere.bin");
    let stiffness = assemble(&mesh).unwrap();
    let boundary = extract_boundary_faces(&mesh);

    let neumann = neumann_caps(&mesh, &boundary, 10.0);
    let sol_n = solve(&mesh, &stiffness, &boundary, &neumann, 1e-8, 20_000).unwrap();
    assert_current_balance(&stiffness, &sol_n, &boundary, &neumann);

    let cem = cem_caps(&mesh, &boundary, 10.0, 0.003);
    let ground = stimsim_solver::fem::choose_ground_node(&mesh, &boundary, &cem).unwrap();
    let (acem, _) =
        stimsim_solver::fem::build_system(&mesh, &stiffness, &boundary, &cem, ground).unwrap();
    let nd = acem.nrows;
    let xa: Vec<f64> = (0..nd)
        .map(|i| ((i * 37 + 11) % 101) as f64 / 101.0 - 0.5)
        .collect();
    let ya: Vec<f64> = (0..nd)
        .map(|i| ((i * 53 + 7) % 97) as f64 / 97.0 - 0.5)
        .collect();
    let mut axa = vec![0.0; nd];
    let mut aya = vec![0.0; nd];
    acem.matvec(&xa, &mut axa);
    acem.matvec(&ya, &mut aya);
    let lhsa: f64 = axa.iter().zip(&ya).map(|(u, v)| u * v).sum();
    let rhsa: f64 = xa.iter().zip(&aya).map(|(u, v)| u * v).sum();
    assert!(
        (lhsa - rhsa).abs() / lhsa.abs().max(rhsa.abs()) < 1e-11,
        "augmented CEM matrix is asymmetric"
    );
    let sol_c = solve(&mesh, &stiffness, &boundary, &cem, 1e-8, 20_000).unwrap();
    assert_current_balance(&stiffness, &sol_c, &boundary, &cem);

    let mut inverted = neumann.clone();
    inverted[0].current_a *= -1.0;
    inverted[1].current_a *= -1.0;
    let sol_inv = solve(&mesh, &stiffness, &boundary, &inverted, 1e-8, 20_000).unwrap();
    let max_phi = sol_n.phi.iter().fold(0.0f64, |m, x| m.max(x.abs()));
    let max_dev = sol_n
        .phi
        .iter()
        .zip(&sol_inv.phi)
        .map(|(a, b)| (a + b).abs())
        .fold(0.0f64, f64::max);
    assert!(
        max_dev / max_phi < 1e-6,
        "phi polarity deviation {}",
        max_dev / max_phi
    );
    let max_e = sol_n
        .e_tet
        .iter()
        .map(|e| e[0] * e[0] + e[1] * e[1] + e[2] * e[2])
        .fold(0.0f64, f64::max)
        .sqrt();
    let max_e_dev = sol_n
        .e_tet
        .iter()
        .zip(&sol_inv.e_tet)
        .map(|(a, b)| {
            ((a[0] + b[0]).powi(2) + (a[1] + b[1]).powi(2) + (a[2] + b[2]).powi(2)).sqrt()
        })
        .fold(0.0f64, f64::max);
    assert!(
        max_e_dev / max_e < 1e-6,
        "E polarity deviation {}",
        max_e_dev / max_e
    );

    let normals: Vec<_> = boundary
        .iter()
        .map(|f| face_area_normal(&mesh, f).1)
        .collect();
    let en_a = face_normal_component(&sol_n.e_tet, &boundary, &normals);
    let en_b = face_normal_component(&sol_inv.e_tet, &boundary, &normals);
    let scale = en_a.iter().fold(0.0f64, |m, x| m.max(x.abs()));
    let dev = en_a
        .iter()
        .zip(&en_b)
        .map(|(a, b)| (a + b).abs())
        .fold(0.0f64, f64::max);
    assert!(dev / scale < 1e-6, "E_n sign deviation {}", dev / scale);
}

fn inv3(m: [[f64; 3]; 3]) -> [[f64; 3]; 3] {
    let det = m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
        - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
        + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    [
        [
            (m[1][1] * m[2][2] - m[1][2] * m[2][1]) / det,
            (m[0][2] * m[2][1] - m[0][1] * m[2][2]) / det,
            (m[0][1] * m[1][2] - m[0][2] * m[1][1]) / det,
        ],
        [
            (m[1][2] * m[2][0] - m[1][0] * m[2][2]) / det,
            (m[0][0] * m[2][2] - m[0][2] * m[2][0]) / det,
            (m[0][2] * m[1][0] - m[0][0] * m[1][2]) / det,
        ],
        [
            (m[1][0] * m[2][1] - m[1][1] * m[2][0]) / det,
            (m[0][1] * m[2][0] - m[0][0] * m[2][1]) / det,
            (m[0][0] * m[1][1] - m[0][1] * m[1][0]) / det,
        ],
    ]
}

fn locate(mesh: &Mesh, p_mm: [f64; 3]) -> Option<(usize, [f64; 4])> {
    let mut data = Vec::with_capacity(mesh.tets.len());
    for tet in &mesh.tets {
        let mut c = [0.0; 3];
        for &v in tet {
            for k in 0..3 {
                c[k] += mesh.nodes[v as usize][k] / 4.0;
            }
        }
        let mut r2 = 0.0f64;
        for &v in tet {
            let q = mesh.nodes[v as usize];
            let d2 = (q[0] - c[0]).powi(2) + (q[1] - c[1]).powi(2) + (q[2] - c[2]).powi(2);
            r2 = r2.max(d2);
        }
        data.push((c, r2));
    }
    for (ti, tet) in mesh.tets.iter().enumerate() {
        let (c, r2) = data[ti];
        let d2 = (p_mm[0] - c[0]).powi(2) + (p_mm[1] - c[1]).powi(2) + (p_mm[2] - c[2]).powi(2);
        if d2 > r2 * 1.2 + 1e-6 {
            continue;
        }
        let x0 = mesh.nodes[tet[0] as usize];
        let x1 = mesh.nodes[tet[1] as usize];
        let x2 = mesh.nodes[tet[2] as usize];
        let x3 = mesh.nodes[tet[3] as usize];
        let m = [
            [x1[0] - x0[0], x2[0] - x0[0], x3[0] - x0[0]],
            [x1[1] - x0[1], x2[1] - x0[1], x3[1] - x0[1]],
            [x1[2] - x0[2], x2[2] - x0[2], x3[2] - x0[2]],
        ];
        let inv = inv3(m);
        let d = [p_mm[0] - x0[0], p_mm[1] - x0[1], p_mm[2] - x0[2]];
        let mut l = [0.0; 3];
        for i in 0..3 {
            l[i] = inv[i][0] * d[0] + inv[i][1] * d[1] + inv[i][2] * d[2];
        }
        let w = [1.0 - l[0] - l[1] - l[2], l[0], l[1], l[2]];
        if w.iter().all(|&x| x >= -1e-8 && x <= 1.0 + 1e-8) {
            return Some((ti, w));
        }
    }
    None
}

#[test]
fn test_layered_sphere_against_analytic_legendre_reference() {
    // Benchmark-only averaged brain conductivity (0.33 S/m), per SRS 8.2.
    let mesh = load_mesh("layered_sphere.bin");
    let stiffness = assemble(&mesh).unwrap();
    let boundary = extract_boundary_faces(&mesh);
    let electrodes = neumann_caps(&mesh, &boundary, 10.0);
    let sol = solve(&mesh, &stiffness, &boundary, &electrodes, 1e-8, 50_000).unwrap();
    let refjson: Value =
        serde_json::from_str(&fs::read_to_string("tests/data/analytic_reference.json").unwrap())
            .unwrap();
    let mut rows = Vec::new();
    for p in refjson["points"].as_array().unwrap() {
        let pm = [
            p["x"].as_f64().unwrap() * 1e3,
            p["y"].as_f64().unwrap() * 1e3,
            p["z"].as_f64().unwrap() * 1e3,
        ];
        if let Some((ti, w)) = locate(&mesh, pm) {
            let tet = mesh.tets[ti];
            let mut phi = 0.0;
            for a in 0..4 {
                phi += w[a] * sol.phi[tet[a] as usize];
            }
            let em =
                (sol.e_tet[ti][0].powi(2) + sol.e_tet[ti][1].powi(2) + sol.e_tet[ti][2].powi(2))
                    .sqrt();
            rows.push((
                phi,
                p["v"].as_f64().unwrap(),
                em,
                p["e_mag"].as_f64().unwrap(),
            ));
        }
    }
    assert!(
        rows.len() > 250,
        "too few reference points located: {}",
        rows.len()
    );
    let mean_diff = rows.iter().map(|x| x.0 - x.1).sum::<f64>() / rows.len() as f64;
    let mut num = 0.0;
    let mut den = 0.0;
    let mut ne = 0.0;
    let mut de = 0.0;
    for (f, a, e, ae) in &rows {
        num += (f - a - mean_diff).powi(2);
        den += a * a;
        ne += (e - ae).powi(2);
        de += ae * ae;
    }
    let phi_err = (num / den).sqrt();
    let e_err = (ne / de).sqrt();
    println!(
        "analytic benchmark: points={} phi_rel_l2={:.6e} e_rel_l2={:.6e}",
        rows.len(),
        phi_err,
        e_err
    );
    assert!(phi_err < 0.05, "potential relative L2 error {phi_err}");
    assert!(e_err < 0.10, "E relative L2 error {e_err}");
}

fn face_current_densities(
    mesh: &Mesh,
    sol: &stimsim_solver::Solution,
    boundary: &[BoundaryFace],
    el: &Electrode,
) -> Vec<f64> {
    if let ElectrodeBc::Cem { z_ohm_m2 } = el.bc {
        let u = sol.electrode_u[0];
        return el
            .faces
            .iter()
            .map(|&fi| {
                let f = boundary[fi as usize];
                let phi_avg = f.nodes.iter().map(|&v| sol.phi[v as usize]).sum::<f64>() / 3.0;
                (u - phi_avg) / z_ohm_m2
            })
            .collect();
    }
    let normals: Vec<_> = boundary
        .iter()
        .map(|f| face_area_normal(mesh, f).1)
        .collect();
    let en = face_normal_component(&sol.e_tet, boundary, &normals);
    el.faces
        .iter()
        .map(|&fi| {
            let f = boundary[fi as usize];
            mesh.tet_sigma[f.tet as usize] * en[fi as usize]
        })
        .collect()
}

#[test]
fn test_cem_edge_effect_decreases_with_contact_impedance() {
    let mesh = load_mesh("homogeneous_sphere.bin");
    let stiffness = assemble(&mesh).unwrap();
    let boundary = extract_boundary_faces(&mesh);
    // Half-angle for an approximately 20 mm diameter patch on an R95 mm sphere.
    let alpha = (10.0f64 / 95.0).to_degrees();
    let low_z = cem_caps(&mesh, &boundary, alpha, 0.003);
    let high_z = cem_caps(&mesh, &boundary, alpha, 0.05);
    let sol_low = solve(&mesh, &stiffness, &boundary, &low_z, 1e-8, 30_000).unwrap();
    let sol_high = solve(&mesh, &stiffness, &boundary, &high_z, 1e-8, 30_000).unwrap();
    let ratio = |sol: &stimsim_solver::Solution, el: &Electrode| {
        let mut q = face_current_densities(&mesh, sol, &boundary, el);
        q.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let median = q[q.len() / 2];
        let p95 = q[(q.len() as f64 * 0.95).floor() as usize];
        p95 / median
    };
    let r_low = ratio(&sol_low, &low_z[0]);
    let r_high = ratio(&sol_high, &high_z[0]);
    println!("CEM edge ratios: low_z={r_low:.3}, high_z={r_high:.3}");
    assert!(r_low > 1.5, "weak low-z edge effect: {r_low}");
    assert!(
        r_high < r_low,
        "high-z distribution is not smoother: low {r_low}, high {r_high}"
    );
}

#[test]
fn test_roi_stats_weighting() {
    let mesh = load_mesh("homogeneous_sphere.bin");
    let values: Vec<f64> = (0..mesh.tets.len()).map(|i| (i % 100) as f64).collect();
    let mask = vec![true; mesh.tets.len()];
    let stats = stimsim_solver::roi_stats(&mesh, &values, &mask);
    assert!(stats.mean > 0.0 && stats.p95 <= stats.p99 && stats.p99 <= stats.max);
    assert!(stats.max <= 99.0);
    for tet in &mesh.tets[..100.min(mesh.tets.len())] {
        let (_, vol) = tet_gradients(&mesh, *tet);
        assert!(vol > 0.0);
    }
}
