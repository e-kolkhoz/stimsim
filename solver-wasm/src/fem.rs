use crate::{BoundaryFace, Electrode, ElectrodeBc, Mesh, Solution};
use std::collections::HashMap;
use std::fmt;

#[derive(Clone, Debug)]
pub struct CsrMatrix {
    pub nrows: usize,
    pub ncols: usize,
    pub row_ptr: Vec<usize>,
    pub col_idx: Vec<usize>,
    pub values: Vec<f64>,
}

impl CsrMatrix {
    pub fn matvec(&self, x: &[f64], y: &mut [f64]) {
        debug_assert_eq!(x.len(), self.ncols);
        debug_assert_eq!(y.len(), self.nrows);
        for row in 0..self.nrows {
            let mut acc = 0.0;
            for p in self.row_ptr[row]..self.row_ptr[row + 1] {
                acc += self.values[p] * x[self.col_idx[p]];
            }
            y[row] = acc;
        }
    }

    pub fn diag(&self) -> Vec<f64> {
        let mut d = vec![0.0; self.nrows];
        for row in 0..self.nrows {
            for p in self.row_ptr[row]..self.row_ptr[row + 1] {
                if self.col_idx[p] == row {
                    d[row] = self.values[p];
                    break;
                }
            }
        }
        d
    }
}

#[derive(Debug)]
pub enum FemError {
    InvalidMesh(String),
    InvalidElectrode(String),
    NonZeroCurrentSum(f64),
    NoGroundNode,
    Solver(String),
}

impl fmt::Display for FemError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidMesh(e) => write!(f, "invalid mesh: {e}"),
            Self::InvalidElectrode(e) => write!(f, "invalid electrode: {e}"),
            Self::NonZeroCurrentSum(e) => {
                write!(f, "sum of electrode currents is {e}, expected zero")
            }
            Self::NoGroundNode => write!(f, "no free node available as ground"),
            Self::Solver(e) => write!(f, "solver: {e}"),
        }
    }
}
impl std::error::Error for FemError {}

#[inline]
pub(crate) fn node_m(mesh: &Mesh, i: u32) -> [f64; 3] {
    let p = mesh.nodes[i as usize];
    [p[0] * 1e-3, p[1] * 1e-3, p[2] * 1e-3]
}

pub(crate) fn sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
pub(crate) fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
pub(crate) fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

pub fn extract_boundary_faces(mesh: &Mesh) -> Vec<BoundaryFace> {
    const TET_FACES: [[usize; 3]; 4] = [[1, 2, 3], [0, 3, 2], [0, 1, 3], [0, 2, 1]];
    let mut counts: HashMap<[u32; 3], (usize, u32)> = HashMap::new();
    for (ti, tet) in mesh.tets.iter().enumerate() {
        for f in TET_FACES {
            let tri = [tet[f[0]], tet[f[1]], tet[f[2]]];
            let mut key = tri;
            key.sort_unstable();
            counts
                .entry(key)
                .and_modify(|x| x.0 += 1)
                .or_insert((1, ti as u32));
        }
    }
    let mut out = Vec::new();
    for (key, (count, ti)) in counts {
        if count != 1 {
            continue;
        }
        let tet = mesh.tets[ti as usize];
        let pos = key
            .iter()
            .map(|x| tet.iter().position(|y| y == x).unwrap())
            .collect::<Vec<_>>();
        let opposite_local = (0..4).find(|i| !pos.contains(i)).unwrap();
        let mut tri = key;
        let a = node_m(mesh, tri[0]);
        let b = node_m(mesh, tri[1]);
        let c = node_m(mesh, tri[2]);
        let d = node_m(mesh, tet[opposite_local]);
        let n = cross(sub(b, a), sub(c, a));
        if dot(n, sub(d, a)) > 0.0 {
            tri.swap(1, 2);
        }
        out.push(BoundaryFace {
            nodes: tri,
            tet: ti,
        });
    }
    out.sort_by_key(|f| (f.nodes[0], f.nodes[1], f.nodes[2], f.tet));
    out
}

pub(crate) fn inverse3(m: [[f64; 3]; 3]) -> ([[f64; 3]; 3], f64) {
    let det = m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1])
        - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0])
        + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    let inv = [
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
    ];
    (inv, det)
}

pub fn tet_gradients(mesh: &Mesh, tet: [u32; 4]) -> ([[f64; 3]; 4], f64) {
    let x0 = node_m(mesh, tet[0]);
    let x1 = node_m(mesh, tet[1]);
    let x2 = node_m(mesh, tet[2]);
    let x3 = node_m(mesh, tet[3]);
    let a1 = sub(x1, x0);
    let a2 = sub(x2, x0);
    let a3 = sub(x3, x0);
    let m = [
        [a1[0], a2[0], a3[0]],
        [a1[1], a2[1], a3[1]],
        [a1[2], a2[2], a3[2]],
    ];
    let (inv, det) = inverse3(m);
    let mut g = [[0.0; 3]; 4];
    for i in 1..4 {
        g[i] = [inv[i - 1][0], inv[i - 1][1], inv[i - 1][2]];
    }
    for k in 0..3 {
        g[0][k] = -(g[1][k] + g[2][k] + g[3][k]);
    }
    (g, det.abs() / 6.0)
}

pub fn assemble(mesh: &Mesh) -> Result<CsrMatrix, FemError> {
    if mesh.nodes.is_empty() || mesh.tets.len() != mesh.tet_sigma.len() {
        return Err(FemError::InvalidMesh(
            "empty nodes or inconsistent tet arrays".into(),
        ));
    }
    let n = mesh.nodes.len();
    let mut rows: Vec<HashMap<usize, f64>> = (0..n).map(|_| HashMap::new()).collect();
    let mut invalid = 0usize;
    for (ti, tet) in mesh.tets.iter().enumerate() {
        if tet.iter().any(|&i| i as usize >= n) {
            return Err(FemError::InvalidMesh("tet node index out of range".into()));
        }
        let (g, vol) = tet_gradients(mesh, *tet);
        if !vol.is_finite() || vol <= 0.0 {
            invalid += 1;
            continue;
        }
        let sigma = mesh.tet_sigma[ti];
        for a in 0..4 {
            for b in 0..4 {
                let v = sigma * vol * dot(g[a], g[b]);
                if v != 0.0 {
                    *rows[tet[a] as usize].entry(tet[b] as usize).or_insert(0.0) += v;
                }
            }
        }
    }
    if invalid != 0 {
        return Err(FemError::InvalidMesh(format!("{invalid} degenerate tets")));
    }
    Ok(csr_from_rows(rows, n, n))
}

fn csr_from_rows(rows: Vec<HashMap<usize, f64>>, nrows: usize, ncols: usize) -> CsrMatrix {
    let mut row_ptr = Vec::with_capacity(nrows + 1);
    let mut col_idx = Vec::new();
    let mut values = Vec::new();
    row_ptr.push(0);
    for row in rows {
        let mut entries: Vec<_> = row.into_iter().collect();
        entries.sort_unstable_by_key(|x| x.0);
        for (c, v) in entries {
            col_idx.push(c);
            values.push(v);
        }
        row_ptr.push(col_idx.len());
    }
    CsrMatrix {
        nrows,
        ncols,
        row_ptr,
        col_idx,
        values,
    }
}

pub fn face_area_normal(mesh: &Mesh, face: &BoundaryFace) -> (f64, [f64; 3]) {
    let a = node_m(mesh, face.nodes[0]);
    let b = node_m(mesh, face.nodes[1]);
    let c = node_m(mesh, face.nodes[2]);
    let w = cross(sub(b, a), sub(c, a));
    let area = 0.5 * (dot(w, w)).sqrt();
    let len = (dot(w, w)).sqrt();
    (area, [w[0] / len, w[1] / len, w[2] / len])
}

pub fn choose_ground_node(
    mesh: &Mesh,
    boundary_faces: &[BoundaryFace],
    electrodes: &[Electrode],
) -> Result<usize, FemError> {
    let mut used = vec![false; mesh.nodes.len()];
    for el in electrodes {
        for &fi in &el.faces {
            let f = boundary_faces.get(fi as usize).ok_or_else(|| {
                FemError::InvalidElectrode(format!("face index {fi} out of range"))
            })?;
            for &v in &f.nodes {
                used[v as usize] = true;
            }
        }
    }
    (0..mesh.nodes.len())
        .find(|&i| !used[i])
        .ok_or(FemError::NoGroundNode)
}

pub fn electrode_weight(el: &Electrode, i: usize) -> f64 {
    el.weights.as_ref().and_then(|w| w.get(i)).copied().unwrap_or(1.0)
}

pub fn build_system(
    mesh: &Mesh,
    stiffness: &CsrMatrix,
    boundary_faces: &[BoundaryFace],
    electrodes: &[Electrode],
    ground: usize,
) -> Result<(CsrMatrix, Vec<f64>), FemError> {
    let sum: f64 = electrodes.iter().map(|e| e.current_a).sum();
    if sum.abs()
        > 1e-12
            * electrodes
                .iter()
                .map(|e| e.current_a.abs())
                .sum::<f64>()
                .max(1.0)
    {
        return Err(FemError::NonZeroCurrentSum(sum));
    }
    let ncem = electrodes
        .iter()
        .filter(|e| matches!(e.bc, ElectrodeBc::Cem { .. }))
        .count();
    let n = mesh.nodes.len();
    let ndof = n + ncem;
    let mut rows: Vec<HashMap<usize, f64>> = (0..ndof).map(|_| HashMap::new()).collect();
    for r in 0..n {
        for p in stiffness.row_ptr[r]..stiffness.row_ptr[r + 1] {
            if r != ground && stiffness.col_idx[p] != ground {
                rows[r].insert(stiffness.col_idx[p], stiffness.values[p]);
            }
        }
    }
    let mut rhs = vec![0.0; ndof];
    let mut cem_id = 0usize;
    for el in electrodes {
        match el.bc {
            ElectrodeBc::NeumannUniform => {
                let mut total_area = 0.0;
                let mut areas = Vec::with_capacity(el.faces.len());
                for (wi, &fi) in el.faces.iter().enumerate() {
                    let f = boundary_faces.get(fi as usize).ok_or_else(|| {
                        FemError::InvalidElectrode(format!("face index {fi} out of range"))
                    })?;
                    let (area, _) = face_area_normal(mesh, &f);
                    let warea = area * electrode_weight(el, wi);
                    total_area += warea;
                    areas.push((f, warea));
                }
                if total_area <= 0.0 {
                    return Err(FemError::InvalidElectrode("zero electrode area".into()));
                }
                let q = el.current_a / total_area;
                for (f, area) in areas {
                    for &v in &f.nodes {
                        rhs[v as usize] += q * area / 3.0;
                    }
                }
            }
            ElectrodeBc::Cem { z_ohm_m2 } => {
                if !(z_ohm_m2 > 0.0) {
                    return Err(FemError::InvalidElectrode("CEM z must be positive".into()));
                }
                let urow = n + cem_id;
                cem_id += 1;
                let invz = 1.0 / z_ohm_m2;
                let mut total_area = 0.0;
                for (wi, &fi) in el.faces.iter().enumerate() {
                    let f = boundary_faces.get(fi as usize).ok_or_else(|| {
                        FemError::InvalidElectrode(format!("face index {fi} out of range"))
                    })?;
                    let (area, _) = face_area_normal(mesh, &f);
                    let area = area * electrode_weight(el, wi);
                    total_area += area;
                    for a in 0..3 {
                        let ia = f.nodes[a] as usize;
                        for b in 0..3 {
                            let ib = f.nodes[b] as usize;
                            let me = if a == b { area / 6.0 } else { area / 12.0 };
                            rows[ia]
                                .entry(ib)
                                .and_modify(|x| *x += me * invz)
                                .or_insert(me * invz);
                        }
                        let coup = -area / 3.0 * invz;
                        rows[ia]
                            .entry(urow)
                            .and_modify(|x| *x += coup)
                            .or_insert(coup);
                        rows[urow]
                            .entry(ia)
                            .and_modify(|x| *x += coup)
                            .or_insert(coup);
                    }
                }
                rows[urow].insert(urow, total_area * invz);
                rhs[urow] = el.current_a;
            }
        }
    }

    for r in 0..ndof {
        let remove: Vec<usize> = rows[r]
            .keys()
            .copied()
            .filter(|&c| r == ground || c == ground)
            .collect();
        for c in remove {
            rows[r].remove(&c);
        }
    }
    rhs[ground] = 0.0;
    rows[ground].clear();
    rows[ground].insert(ground, 1.0);
    Ok((csr_from_rows(rows, ndof, ndof), rhs))
}

fn dot_vec(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

pub trait Preconditioner {
    fn apply(&self, r: &[f64], z: &mut [f64]);
}

pub struct Jacobi {
    inv_diag: Vec<f64>,
}

impl Jacobi {
    pub fn new(a: &CsrMatrix) -> Self {
        let inv_diag = a
            .diag()
            .into_iter()
            .map(|x| if x.abs() > 1e-30 { 1.0 / x } else { 1.0 })
            .collect();
        Self { inv_diag }
    }
}

impl Preconditioner for Jacobi {
    fn apply(&self, r: &[f64], z: &mut [f64]) {
        for i in 0..r.len() {
            z[i] = self.inv_diag[i] * r[i];
        }
    }
}

pub fn pcg<P: Preconditioner>(
    a: &CsrMatrix,
    b: &[f64],
    pre: &P,
    tol_rel: f64,
    max_iter: usize,
) -> Result<(Vec<f64>, usize, f64), FemError> {
    let n = b.len();
    let mut x = vec![0.0; n];
    let mut r = b.to_vec();
    let mut z = vec![0.0; n];
    pre.apply(&r, &mut z);
    let mut p = z.clone();
    let mut rz = dot_vec(&r, &z);
    let bnorm = b.iter().map(|x| x * x).sum::<f64>().sqrt();
    if bnorm == 0.0 {
        return Ok((x, 0, 0.0));
    }
    let mut ap = vec![0.0; n];
    let mut iter = 0usize;
    while iter < max_iter {
        a.matvec(&p, &mut ap);
        let pap = dot_vec(&p, &ap);
        if pap.abs() < 1e-300 {
            return Err(FemError::Solver("PCG breakdown".into()));
        }
        let alpha = rz / pap;
        for i in 0..n {
            x[i] += alpha * p[i];
            r[i] -= alpha * ap[i];
        }
        iter += 1;
        let rnorm = r.iter().map(|x| x * x).sum::<f64>().sqrt();
        if rnorm / bnorm <= tol_rel {
            return Ok((x, iter, rnorm / bnorm));
        }
        pre.apply(&r, &mut z);
        let rz_new = dot_vec(&r, &z);
        let beta = rz_new / rz;
        for i in 0..n {
            p[i] = z[i] + beta * p[i];
        }
        rz = rz_new;
    }
    let mut ax = vec![0.0; n];
    a.matvec(&x, &mut ax);
    for i in 0..n {
        r[i] = b[i] - ax[i];
    }
    let rnorm = r.iter().map(|x| x * x).sum::<f64>().sqrt();
    Err(FemError::Solver(format!(
        "PCG did not converge after {max_iter} iterations, rel residual {}",
        rnorm / bnorm
    )))
}

pub fn solve(
    mesh: &Mesh,
    stiffness: &CsrMatrix,
    boundary_faces: &[BoundaryFace],
    electrodes: &[Electrode],
    tol_rel: f64,
    max_iter: usize,
) -> Result<Solution, FemError> {
    let ground = choose_ground_node(mesh, boundary_faces, electrodes)?;
    let (a, rhs) = build_system(mesh, stiffness, boundary_faces, electrodes, ground)?;
    let jacobi = Jacobi::new(&a);
    let (x, iterations, residual) = pcg(&a, &rhs, &jacobi, tol_rel, max_iter)?;
    let phi = x[..mesh.nodes.len()].to_vec();
    let mut electrode_u = Vec::new();
    let mut cem = 0usize;
    for el in electrodes {
        if matches!(el.bc, ElectrodeBc::Cem { .. }) {
            electrode_u.push(x[mesh.nodes.len() + cem]);
            cem += 1;
        } else {
            electrode_u.push(0.0);
        }
    }
    let mut e_tet = Vec::with_capacity(mesh.tets.len());
    for tet in &mesh.tets {
        let (g, _) = tet_gradients(mesh, *tet);
        let mut grad = [0.0; 3];
        for a in 0..4 {
            let pv = phi[tet[a] as usize];
            for k in 0..3 {
                grad[k] += pv * g[a][k];
            }
        }
        e_tet.push([-grad[0], -grad[1], -grad[2]]);
    }
    Ok(Solution {
        phi,
        e_tet,
        electrode_u,
        iterations,
        residual,
    })
}

pub fn j_tet(mesh: &Mesh, e_tet: &[[f64; 3]]) -> Vec<[f64; 3]> {
    e_tet
        .iter()
        .enumerate()
        .map(|(i, e)| {
            let s = mesh.tet_sigma[i];
            [s * e[0], s * e[1], s * e[2]]
        })
        .collect()
}

pub fn node_average(mesh: &Mesh, values_tet: &[[f64; 3]], mask: Option<&[bool]>) -> Vec<[f64; 3]> {
    let mut sum = vec![[0.0; 3]; mesh.nodes.len()];
    let mut wsum = vec![0.0; mesh.nodes.len()];
    for (ti, tet) in mesh.tets.iter().enumerate() {
        if let Some(m) = mask {
            if !m.get(ti).copied().unwrap_or(false) {
                continue;
            }
        }
        let (_, vol) = tet_gradients(mesh, *tet);
        for &v in tet {
            let vi = v as usize;
            for k in 0..3 {
                sum[vi][k] += vol * values_tet[ti][k];
            }
            wsum[vi] += vol;
        }
    }
    for i in 0..sum.len() {
        if wsum[i] > 0.0 {
            for k in 0..3 {
                sum[i][k] /= wsum[i];
            }
        }
    }
    sum
}

pub fn face_normal_component(
    e_tet: &[[f64; 3]],
    faces_with_adjacent_tet: &[BoundaryFace],
    outward_normals: &[[f64; 3]],
) -> Vec<f64> {
    faces_with_adjacent_tet
        .iter()
        .enumerate()
        .map(|(i, f)| {
            let e = e_tet[f.tet as usize];
            let n = outward_normals[i];
            -(e[0] * n[0] + e[1] * n[1] + e[2] * n[2])
        })
        .collect()
}

pub fn electrode_consistent_fluxes(
    stiffness: &CsrMatrix,
    solution: &Solution,
    boundary_faces: &[BoundaryFace],
    electrodes: &[Electrode],
) -> Vec<f64> {
    // Consistent FEM boundary flux: sum of volumetric reactions K*phi at contact nodes.
    let mut kphi = vec![0.0; solution.phi.len()];
    stiffness.matvec(&solution.phi, &mut kphi);
    electrodes
        .iter()
        .map(|el| {
            let mut nodes: Vec<u32> = el
                .faces
                .iter()
                .flat_map(|&fi| boundary_faces[fi as usize].nodes)
                .collect();
            nodes.sort_unstable();
            nodes.dedup();
            nodes.iter().map(|&v| kphi[v as usize]).sum()
        })
        .collect()
}

pub fn electrode_raw_normal_fluxes(
    mesh: &Mesh,
    solution: &Solution,
    boundary_faces: &[BoundaryFace],
    electrodes: &[Electrode],
) -> Vec<f64> {
    let normals: Vec<_> = boundary_faces
        .iter()
        .map(|f| face_area_normal(mesh, f).1)
        .collect();
    let en_all = face_normal_component(&solution.e_tet, boundary_faces, &normals);
    electrodes
        .iter()
        .map(|el| {
            el.faces
                .iter()
                .enumerate()
                .map(|(wi, &fi)| {
                    let f = boundary_faces[fi as usize];
                    let (area, _) = face_area_normal(mesh, &f);
                    mesh.tet_sigma[f.tet as usize] * en_all[fi as usize] * area * electrode_weight(el, wi)
                })
                .sum()
        })
        .collect()
}

pub struct RoiStats {
    pub mean: f64,
    pub p95: f64,
    pub p99: f64,
    pub max: f64,
}

fn weighted_quantile(items: &mut [(f64, f64)], q: f64) -> f64 {
    items.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
    let total: f64 = items.iter().map(|x| x.1).sum();
    let target = q * total;
    let mut acc = 0.0;
    for &(v, w) in items.iter() {
        acc += w;
        if acc >= target {
            return v;
        }
    }
    items.last().map(|x| x.0).unwrap_or(0.0)
}

pub fn roi_stats(mesh: &Mesh, values_tet: &[f64], roi_ids: &[bool]) -> RoiStats {
    let mut items = Vec::new();
    let mut sw = 0.0;
    let mut sx = 0.0;
    let mut max = 0.0f64;
    for (ti, useit) in roi_ids.iter().enumerate() {
        if !*useit {
            continue;
        }
        let (_, vol) = tet_gradients(mesh, mesh.tets[ti]);
        let v = values_tet[ti];
        items.push((v, vol));
        sw += vol;
        sx += v * vol;
        max = max.max(v);
    }
    if sw == 0.0 {
        return RoiStats {
            mean: 0.0,
            p95: 0.0,
            p99: 0.0,
            max: 0.0,
        };
    }
    let mut items95 = items.clone();
    let p95 = weighted_quantile(&mut items95, 0.95);
    let p99 = weighted_quantile(&mut items, 0.99);
    RoiStats {
        mean: sx / sw,
        p95,
        p99,
        max,
    }
}
