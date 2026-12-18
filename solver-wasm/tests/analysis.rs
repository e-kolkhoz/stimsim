use std::collections::HashMap;
use stimsim_solver::analysis::{
    extract_tissue_surface, node_values_in_tissue, prepare_tissue_points, roi_point_tets, sample_plane_in_mesh, sample_point_in_mesh,
    sample_points_in_mesh, sample_points_in_tissue, sample_prepared_tissue_points, sample_tets, sample_tets_en, select_electrode_faces, select_electrode_faces_weighted,
    surface_normal_component, ElectrodeSelectionSpec, SpatialGrid, NO_TET,
};
use stimsim_solver::binio::StimsimBin;
use stimsim_solver::fem::{assemble, extract_boundary_faces, face_area_normal, solve};
use stimsim_solver::{Electrode, ElectrodeBc, Mesh};

fn load() -> Mesh {
    StimsimBin::open("tests/data/layered_sphere.bin")
        .unwrap()
        .mesh()
        .unwrap()
}

fn test_solution(
    mesh: &Mesh,
) -> (
    stimsim_solver::fem::CsrMatrix,
    Vec<stimsim_solver::BoundaryFace>,
    stimsim_solver::Solution,
) {
    let stiffness = assemble(mesh).unwrap();
    let boundary = extract_boundary_faces(mesh);
    let spec_n = ElectrodeSelectionSpec {
        center: [0.0, 0.0, 95.0],
        normal: [0.0, 0.0, 1.0],
        shape: "circle".into(),
        d_mm: Some(20.0),
        w_mm: None,
        h_mm: None,
        rot_deg: 0.0,
        tissue_id: Some(4),
        tissue_ids: None,
    };
    let mut spec_s = spec_n.clone();
    spec_s.center = [0.0, 0.0, -95.0];
    spec_s.normal = [0.0, 0.0, -1.0];
    let electrodes = vec![
        Electrode {
            faces: select_electrode_faces(mesh, &boundary, &spec_n).unwrap(),
            weights: None,
            current_a: 1e-3,
            bc: ElectrodeBc::NeumannUniform,
        },
        Electrode {
            faces: select_electrode_faces(mesh, &boundary, &spec_s).unwrap(),
            weights: None,
            current_a: -1e-3,
            bc: ElectrodeBc::NeumannUniform,
        },
    ];
    let sol = solve(mesh, &stiffness, &boundary, &electrodes, 1e-8, 50_000).unwrap();
    (stiffness, boundary, sol)
}

fn tet_centroid(mesh: &Mesh, ti: usize) -> [f64; 3] {
    let mut c = [0.0; 3];
    for &vi in &mesh.tets[ti] {
        for k in 0..3 {
            c[k] += mesh.nodes[vi as usize][k] * 0.25;
        }
    }
    c
}

#[test]
fn test_roi_point_tets_and_sample_tets() {
    let mesh = load();
    let (_, _, sol) = test_solution(&mesh);
    let origin = [0.0, 0.0, 40.0];
    let mut tet_roi = vec![0u16; mesh.tets.len()];
    for ti in 0..mesh.tets.len() {
        let c = tet_centroid(&mesh, ti);
        let d2 = (c[0] - origin[0]).powi(2) + (c[1] - origin[1]).powi(2) + (c[2] - origin[2]).powi(2);
        if d2 < 25.0 * 25.0 {
            tet_roi[ti] = 1;
        }
    }
    let roi_tets: Vec<usize> = (0..mesh.tets.len()).filter(|&ti| tet_roi[ti] == 1).collect();
    assert!(!roi_tets.is_empty());

    let ti = roi_tets[0];
    let c = tet_centroid(&mesh, ti);
    let out = roi_point_tets(&mesh, &tet_roi, &[c[0], c[1], c[2]], 1);
    assert_eq!(out, vec![ti as u32]);

    let p = [0.0, 0.0, -60.0];
    let out = roi_point_tets(&mesh, &tet_roi, &[p[0], p[1], p[2]], 1);
    assert_eq!(out.len(), 1);
    let got = out[0] as usize;
    assert_eq!(tet_roi[got], 1);
    let mut expected = usize::MAX;
    let mut best = f64::INFINITY;
    for &candidate in &roi_tets {
        let cc = tet_centroid(&mesh, candidate);
        let d2 = (cc[0] - p[0]).powi(2) + (cc[1] - p[1]).powi(2) + (cc[2] - p[2]).powi(2);
        if d2 < best {
            best = d2;
            expected = candidate;
        }
    }
    assert_eq!(got, expected);

    let empty = roi_point_tets(&mesh, &tet_roi, &[p[0], p[1], p[2], c[0], c[1], c[2]], 7);
    assert_eq!(empty, vec![NO_TET, NO_TET]);

    let samples = sample_tets(&mesh, &sol, &[ti as u32, NO_TET]);
    assert_eq!(samples.len(), 8);
    assert_eq!(samples[0] as u8, mesh.tet_tissue[ti]);
    let e = sol.e_tet[ti];
    let em = (e[0] * e[0] + e[1] * e[1] + e[2] * e[2]).sqrt() as f32;
    assert!((samples[2] - em).abs() / em < 1e-6, "sample |E| {} vs {em}", samples[2]);
    assert!((samples[3] - (mesh.tet_sigma[ti] as f32) * em).abs() / ((mesh.tet_sigma[ti] as f32) * em) < 1e-6);
    assert!(samples[4..8].iter().all(|x| x.is_nan()));
}


#[test]
fn test_prepared_tissue_points_match_direct() {
    let mesh = load();
    let (_, _, sol) = test_solution(&mesh);
    let surf = extract_tissue_surface(&mesh, 1);
    let mut xyz = Vec::new();
    let mut normals = Vec::new();
    for f in surf.iter().take(12) {
        let mut c = [0.0; 3];
        for &vi in &f.nodes {
            for k in 0..3 { c[k] += mesh.nodes[vi as usize][k] / 3.0; }
        }
        let l = (c[0] * c[0] + c[1] * c[1] + c[2] * c[2]).sqrt();
        let n = [c[0] / l, c[1] / l, c[2] / l];
        for k in 0..3 {
            xyz.push(c[k] + 0.3 * n[k]);
            normals.push(n[k]);
        }
    }
    xyz.extend_from_slice(&[500.0, 500.0, 500.0]);
    normals.extend_from_slice(&[0.0, 0.0, 1.0]);
    let grid = SpatialGrid::new(&mesh);
    let offsets = [1.0, 0.5, 1.5, 2.0, 3.0];
    let direct = sample_points_in_tissue(&mesh, &grid, &sol, &xyz, &normals, 1, &offsets, 4.0);
    let prepared = prepare_tissue_points(&mesh, &grid, &xyz, &normals, 1, &offsets, 4.0);
    let fast = sample_prepared_tissue_points(&mesh, &sol, &prepared);
    assert_eq!(direct.len(), fast.len());
    for (a, b) in direct.iter().zip(fast.iter()) {
        assert_eq!(a.to_bits(), b.to_bits());
    }
}

#[test]
fn test_tissue_surface_closed_and_oriented() {
    let mesh = load();
    let surface = extract_tissue_surface(&mesh, 1);
    assert!(!surface.is_empty());
    let mut edges: HashMap<(u32, u32), usize> = HashMap::new();
    for f in &surface {
        for (a, b) in [(0, 1), (1, 2), (2, 0)] {
            let x = f.nodes[a];
            let y = f.nodes[b];
            edges
                .entry((x.min(y), x.max(y)))
                .and_modify(|n| *n += 1)
                .or_insert(1);
        }
        let (_, n) = face_area_normal(&mesh, f);
        let mut c = [0.0; 3];
        for &v in &f.nodes {
            for k in 0..3 {
                c[k] += mesh.nodes[v as usize][k] / 3.0;
            }
        }
        assert!(
            c[0] * n[0] + c[1] * n[1] + c[2] * n[2] > 0.0,
            "brain surface normal points inward"
        );
    }
    assert!(
        edges.values().all(|&n| n == 2),
        "brain tissue surface is not closed"
    );
}

#[test]
fn test_electrode_selection_area_circle() {
    let mesh = load();
    let boundary = extract_boundary_faces(&mesh);
    let spec = ElectrodeSelectionSpec {
        center: [0.0, 0.0, 95.0],
        normal: [0.0, 0.0, 1.0],
        shape: "circle".into(),
        d_mm: Some(20.0),
        w_mm: None,
        h_mm: None,
        rot_deg: 0.0,
        tissue_id: Some(4),
        tissue_ids: None,
    };
    let pairs = select_electrode_faces_weighted(&mesh, &boundary, &spec).unwrap();
    let area_m2: f64 = pairs
        .iter()
        .map(|&(fi, w)| face_area_normal(&mesh, &boundary[fi as usize]).0 * w)
        .sum();
    let area_mm2 = area_m2 * 1e6;
    let ideal = std::f64::consts::PI * 10.0 * 10.0;
    println!(
        "selected faces={} area_mm2={area_mm2:.3} ideal={ideal:.3}",
        pairs.len()
    );
    assert!(
        (area_mm2 - ideal).abs() / ideal < 0.02,
        "area {area_mm2}, ideal {ideal}"
    );
}

#[test]
fn test_solution_derived_surfaces_and_sampling() {
    let mesh = load();
    let (_, _, sol) = test_solution(&mesh);
    let vals = node_values_in_tissue(&mesh, &sol, 1);
    assert_eq!(vals.len(), mesh.nodes.len() * 3);
    assert!(vals
        .chunks_exact(3)
        .any(|x| x[0].is_finite() && x[1].is_finite() && x[2].is_finite()));
    assert!(vals.chunks_exact(3).any(|x| x[0].is_nan()));

    let brain_surface = extract_tissue_surface(&mesh, 1);
    let en = surface_normal_component(&mesh, &sol, &brain_surface);
    let mut north = 0.0;
    let mut nn = 0usize;
    let mut south = 0.0;
    let mut ns = 0usize;
    for f in &brain_surface {
        let mut c = [0.0; 3];
        for &v in &f.nodes {
            for k in 0..3 {
                c[k] += mesh.nodes[v as usize][k] / 3.0;
            }
        }
        for &v in &f.nodes {
            let x = en[v as usize];
            if x.is_finite() {
                if c[2] > 50.0 {
                    north += x as f64;
                    nn += 1;
                } else if c[2] < -50.0 {
                    south += x as f64;
                    ns += 1;
                }
            }
        }
    }
    assert!(north / (nn as f64) > 0.0, "north E_n must be positive");
    assert!(south / (ns as f64) < 0.0, "south E_n must be negative");

    let grid = SpatialGrid::new(&mesh);
    let center = sample_point_in_mesh(&mesh, &grid, &sol, 0.0, 0.0, 0.0);
    assert_eq!(center[0], 1.0, "center must be brain tissue");
    assert!(center[1].is_finite() && center[2].is_finite() && center[3].is_finite());
    let plane = sample_plane_in_mesh(&mesh, &grid, &sol, 2, 0.0, 16, 16);
    assert_eq!(plane.len(), 16 * 16 * 4);
    assert!(plane[0].is_nan(), "plane corner outside sphere must be NaN");
    let center_idx = (8 * 16 + 8) * 4;
    assert!(
        plane[center_idx].is_finite(),
        "plane center must be inside mesh"
    );
}

#[test]
fn test_batch_sampling_and_tissue_list_selection() {
    let mesh = load();
    let (_, boundary, sol) = test_solution(&mesh);
    let grid = SpatialGrid::new(&mesh);
    let xyz = vec![0.0, 0.0, 0.0, 200.0, 0.0, 0.0];
    let normals = vec![0.0, 0.0, 1.0, 1.0, 0.0, 0.0];
    let plain = sample_points_in_mesh(&mesh, &grid, &sol, &xyz, None);
    assert_eq!(plain.len(), 8);
    assert_eq!(plain[0] as u8, 1);
    assert!(plain[4].is_nan());
    let en = sample_points_in_mesh(&mesh, &grid, &sol, &xyz, Some(&normals));
    assert_eq!(en.len(), 10);
    assert!(en[4].is_finite());
    assert!(en[9].is_nan());

    let mut spec = ElectrodeSelectionSpec {
        center: [0.0, 0.0, 95.0],
        normal: [0.0, 0.0, 1.0],
        shape: "circle".into(),
        d_mm: Some(20.0),
        w_mm: None,
        h_mm: None,
        rot_deg: 0.0,
        tissue_id: None,
        tissue_ids: Some(vec![4, 7]),
    };
    let with_list = select_electrode_faces(&mesh, &boundary, &spec).unwrap();
    spec.tissue_ids = None;
    spec.tissue_id = Some(4);
    let single = select_electrode_faces(&mesh, &boundary, &spec).unwrap();
    assert_eq!(with_list, single);
}

#[test]
fn test_fractional_rect_area_and_tissue_fallback() {
    let mesh = load();
    let (_, boundary, sol) = test_solution(&mesh);
    let spec = ElectrodeSelectionSpec {
        center: [0.0, 0.0, 95.0],
        normal: [0.0, 0.0, 1.0],
        shape: "rect".into(),
        d_mm: None,
        w_mm: Some(25.0),
        h_mm: Some(50.0),
        rot_deg: 0.0,
        tissue_id: Some(4),
        tissue_ids: None,
    };
    let pairs = select_electrode_faces_weighted(&mesh, &boundary, &spec).unwrap();
    let area_m2: f64 = pairs.iter().map(|&(fi, w)| face_area_normal(&mesh, &boundary[fi as usize]).0 * w).sum();
    let err = (area_m2 * 1e6 - 1250.0).abs() / 1250.0;
    assert!(err < 0.02, "rect area err {err}");

    // Точки чуть наружу от brain-поверхности должны вернуться в brain fallback'ом.
    let surf = extract_tissue_surface(&mesh, 1);
    let mut xyz = Vec::new();
    let mut normals = Vec::new();
    for f in surf.iter().take(100) {
        let mut c = [0.0; 3];
        for &vi in &f.nodes {
            for k in 0..3 { c[k] += mesh.nodes[vi as usize][k] / 3.0; }
        }
        let l = (c[0] * c[0] + c[1] * c[1] + c[2] * c[2]).sqrt();
        let n = [c[0] / l, c[1] / l, c[2] / l];
        for k in 0..3 {
            xyz.push(c[k] + 0.3 * n[k]);
            normals.push(n[k]);
        }
    }
    let grid = SpatialGrid::new(&mesh);
    let out = sample_points_in_tissue(&mesh, &grid, &sol, &xyz, &normals, 1, &[1.0, 0.5, 1.5, 2.0, 3.0], 4.0);
    assert!(out.chunks_exact(5).all(|x| x[0] == 1.0), "not all samples in brain");
}

#[test]
fn test_sample_tets_en() {
    let mesh = load();
    let (_, _, sol) = test_solution(&mesh);
    let ti = 0u32;
    let n = [0.0f32, 0.0, 1.0];
    let out = sample_tets_en(&mesh, &sol, &[ti, ti, NO_TET], &[n[0], n[1], n[2], -n[0], -n[1], -n[2], 0.0, 0.0, 0.0]);
    assert_eq!(out.len(), 15);
    let e = sol.e_tet[ti as usize];
    let expected = -(e[2]) as f32;
    assert!((out[4] - expected).abs() < 1e-6);
    let em = (e[0] * e[0] + e[1] * e[1] + e[2] * e[2]).sqrt() as f32;
    assert!(out[4].abs() <= em + 1e-6);
    assert!((out[9] + out[4]).abs() < 1e-6);
    assert!(out[10..15].iter().all(|x| x.is_nan()));
}
