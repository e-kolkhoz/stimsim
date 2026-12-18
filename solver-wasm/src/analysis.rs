use crate::fem::{cross, dot, face_area_normal, inverse3, node_m, sub, tet_gradients, FemError};
use crate::{BoundaryFace, Mesh, Solution};
use serde::Deserialize;
use std::collections::HashMap;

pub fn extract_tissue_surface(mesh: &Mesh, tissue_id: u8) -> Vec<BoundaryFace> {
    const TET_FACES: [[usize; 3]; 4] = [[1, 2, 3], [0, 3, 2], [0, 1, 3], [0, 2, 1]];
    let mut counts: HashMap<[u32; 3], (usize, [u32; 2])> = HashMap::new();
    for (ti, tet) in mesh.tets.iter().enumerate() {
        for f in TET_FACES {
            let mut key = [tet[f[0]], tet[f[1]], tet[f[2]]];
            key.sort_unstable();
            counts
                .entry(key)
                .and_modify(|x| {
                    if x.0 < 2 {
                        x.1[x.0] = ti as u32;
                    }
                    x.0 += 1;
                })
                .or_insert((1, [ti as u32, u32::MAX]));
        }
    }
    let mut out = Vec::new();
    for (key, (count, owners)) in counts {
        let owner = if count == 1 {
            (mesh.tet_tissue[owners[0] as usize] == tissue_id).then_some(owners[0])
        } else if count == 2 {
            let a = mesh.tet_tissue[owners[0] as usize] == tissue_id;
            let b = mesh.tet_tissue[owners[1] as usize] == tissue_id;
            match (a, b) {
                (true, false) => Some(owners[0]),
                (false, true) => Some(owners[1]),
                _ => None,
            }
        } else {
            None
        };
        let Some(ti) = owner else { continue };
        let tet = mesh.tets[ti as usize];
        let pos: Vec<usize> = key
            .iter()
            .map(|x| tet.iter().position(|y| y == x).unwrap())
            .collect();
        let opposite_local = (0..4).find(|i| !pos.contains(i)).unwrap();
        let mut tri = key;
        let a = node_m(mesh, tri[0]);
        let b = node_m(mesh, tri[1]);
        let c = node_m(mesh, tri[2]);
        let d = node_m(mesh, tet[opposite_local]);
        if dot(cross(sub(b, a), sub(c, a)), sub(d, a)) > 0.0 {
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

pub fn node_values_in_tissue(mesh: &Mesh, solution: &Solution, tissue_id: u8) -> Vec<f32> {
    let mut esum = vec![[0.0f64; 3]; mesh.nodes.len()];
    let mut jsum = vec![[0.0f64; 3]; mesh.nodes.len()];
    let mut wsum = vec![0.0f64; mesh.nodes.len()];
    for (ti, tet) in mesh.tets.iter().enumerate() {
        if mesh.tet_tissue[ti] != tissue_id {
            continue;
        }
        let (_, vol) = tet_gradients(mesh, *tet);
        let e = solution.e_tet[ti];
        let sigma = mesh.tet_sigma[ti];
        let j = [sigma * e[0], sigma * e[1], sigma * e[2]];
        for &v in tet {
            let vi = v as usize;
            for k in 0..3 {
                esum[vi][k] += vol * e[k];
                jsum[vi][k] += vol * j[k];
            }
            wsum[vi] += vol;
        }
    }
    let mut out = vec![f32::NAN; mesh.nodes.len() * 3];
    for i in 0..mesh.nodes.len() {
        if wsum[i] > 0.0 {
            let e = [
                esum[i][0] / wsum[i],
                esum[i][1] / wsum[i],
                esum[i][2] / wsum[i],
            ];
            let j = [
                jsum[i][0] / wsum[i],
                jsum[i][1] / wsum[i],
                jsum[i][2] / wsum[i],
            ];
            let em = (e[0] * e[0] + e[1] * e[1] + e[2] * e[2]).sqrt();
            let jm = (j[0] * j[0] + j[1] * j[1] + j[2] * j[2]).sqrt();
            out[i * 3] = em as f32;
            out[i * 3 + 1] = jm as f32;
            out[i * 3 + 2] = solution.phi[i] as f32;
        }
    }
    out
}

pub fn surface_normal_component(
    mesh: &Mesh,
    solution: &Solution,
    surface: &[BoundaryFace],
) -> Vec<f32> {
    let mut acc = vec![0.0f64; mesh.nodes.len()];
    let mut wsum = vec![0.0f64; mesh.nodes.len()];
    for f in surface {
        let (area, n) = face_area_normal(mesh, f);
        let e = solution.e_tet[f.tet as usize];
        let en = -(e[0] * n[0] + e[1] * n[1] + e[2] * n[2]);
        for &v in &f.nodes {
            acc[v as usize] += en * area;
            wsum[v as usize] += area;
        }
    }
    let mut out = vec![f32::NAN; mesh.nodes.len()];
    for i in 0..out.len() {
        if wsum[i] > 0.0 {
            out[i] = (acc[i] / wsum[i]) as f32;
        }
    }
    out
}

#[derive(Clone, Debug, Deserialize)]
pub struct ElectrodeMaskSpec {
    pub w: usize,
    pub h: usize,
    pub step_mm: f64,
    pub rle: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct ElectrodeSelectionSpec {
    pub center: [f64; 3],
    pub normal: [f64; 3],
    pub shape: String,
    pub d_mm: Option<f64>,
    pub w_mm: Option<f64>,
    pub h_mm: Option<f64>,
    #[serde(default)]
    pub rot_deg: f64,
    pub tissue_id: Option<u8>,
    #[serde(default)]
    pub tissue_ids: Option<Vec<u8>>,
    #[serde(default)]
    pub mask: Option<ElectrodeMaskSpec>,
}

fn norm3(a: [f64; 3]) -> f64 {
    dot(a, a).sqrt()
}
fn normalize(a: [f64; 3]) -> [f64; 3] {
    let l = norm3(a);
    [a[0] / l, a[1] / l, a[2] / l]
}


pub fn decode_mask(spec: &ElectrodeMaskSpec) -> Result<(Vec<u8>, f64), FemError> {
    if spec.w == 0 || spec.h == 0 || spec.w > 512 || spec.h > 512 {
        return Err(FemError::InvalidElectrode("mask dimensions must be in 1..=512".into()));
    }
    if !spec.step_mm.is_finite() || spec.step_mm <= 0.0 || spec.step_mm > 50.0 {
        return Err(FemError::InvalidElectrode("mask step_mm must be finite and in (0, 50]".into()));
    }
    let need = spec.w * spec.h;
    let mut bits = Vec::with_capacity(need);
    let mut bit = 0u8;
    let mut total = 0usize;
    for token in spec.rle.split(',') {
        if token.is_empty() || !token.bytes().all(|b| b.is_ascii_digit()) {
            return Err(FemError::InvalidElectrode("mask RLE contains an invalid token".into()));
        }
        let run: usize = token
            .parse()
            .map_err(|_| FemError::InvalidElectrode("mask RLE contains an invalid token".into()))?;
        total = total
            .checked_add(run)
            .ok_or_else(|| FemError::InvalidElectrode("mask RLE length overflow".into()))?;
        if total > need {
            return Err(FemError::InvalidElectrode("mask RLE length exceeds w*h".into()));
        }
        bits.extend(std::iter::repeat(bit).take(run));
        bit ^= 1;
    }
    if total != need {
        return Err(FemError::InvalidElectrode("mask RLE length must equal w*h".into()));
    }
    if !bits.iter().any(|&x| x != 0) {
        return Err(FemError::InvalidElectrode("mask has no active cells".into()));
    }
    let x0 = -0.5 * spec.w as f64 * spec.step_mm;
    let y0 = -0.5 * spec.h as f64 * spec.step_mm;
    let mut max_r2 = 0.0f64;
    for iy in 0..spec.h {
        for ix in 0..spec.w {
            if bits[iy * spec.w + ix] == 0 {
                continue;
            }
            let xa = x0 + ix as f64 * spec.step_mm;
            let ya = y0 + iy as f64 * spec.step_mm;
            for (x, y) in [
                (xa, ya),
                (xa + spec.step_mm, ya),
                (xa, ya + spec.step_mm),
                (xa + spec.step_mm, ya + spec.step_mm),
            ] {
                max_r2 = max_r2.max(x * x + y * y);
            }
        }
    }
    Ok((bits, max_r2.sqrt()))
}

pub fn select_electrode_faces_weighted(
    mesh: &Mesh,
    boundary: &[BoundaryFace],
    spec: &ElectrodeSelectionSpec,
) -> Result<Vec<(u32, f64)>, FemError> {
    let n = normalize(spec.normal);
    let ez = [0.0, 0.0, 1.0];
    let mut v = [
        ez[0] - dot(ez, n) * n[0],
        ez[1] - dot(ez, n) * n[1],
        ez[2] - dot(ez, n) * n[2],
    ];
    if norm3(v) < 1e-3 {
        let ey = [0.0, 1.0, 0.0];
        v = [
            ey[0] - dot(ey, n) * n[0],
            ey[1] - dot(ey, n) * n[1],
            ey[2] - dot(ey, n) * n[2],
        ];
    }
    v = normalize(v);
    let u = normalize(cross(v, n));
    let rot = spec.rot_deg.to_radians();
    let (cr, sr) = (rot.cos(), rot.sin());
    let custom_mask = if matches!(spec.shape.as_str(), "custom" | "mask") {
        let m = spec
            .mask
            .as_ref()
            .ok_or_else(|| FemError::InvalidElectrode("custom electrode requires mask".into()))?;
        Some(decode_mask(m)?)
    } else {
        None
    };
    let depth_limit = if let Some((_, max_r)) = &custom_mask {
        15.0_f64.max(max_r * 0.65).min(55.0)
    } else {
        15.0
    };
    let mut out = Vec::new();
    for (fi, f) in boundary.iter().enumerate() {
        let tid = mesh.tet_tissue[f.tet as usize];
        let tissue_ok = if let Some(ids) = &spec.tissue_ids {
            ids.contains(&tid)
        } else {
            spec.tissue_id == Some(tid)
        };
        if !tissue_ok {
            continue;
        }
        let (_, nf) = face_area_normal(mesh, f);
        if dot(nf, n) <= 0.3 {
            continue;
        }
        let mut c = [0.0; 3];
        for &vi in &f.nodes {
            for k in 0..3 {
                c[k] += mesh.nodes[vi as usize][k] / 3.0;
            }
        }
        let dc = sub(c, spec.center);
        let depth = dot(dc, n);
        if depth.abs() > depth_limit {
            continue;
        }
        let verts = [
            mesh.nodes[f.nodes[0] as usize],
            mesh.nodes[f.nodes[1] as usize],
            mesh.nodes[f.nodes[2] as usize],
        ];
        // 15-точечная регулярная барицентрическая решётка i+j+k=4.
        let mut inside_count = 0usize;
        let mut total_count = 0usize;
        for i in 0..=4usize {
            for j in 0..=(4 - i) {
                let k = 4 - i - j;
                let b = [i as f64 / 4.0, j as f64 / 4.0, k as f64 / 4.0];
                let mut q = [0.0; 3];
                for a in 0..3 {
                    for m in 0..3 {
                        q[m] += b[a] * verts[a][m];
                    }
                }
                let dq = sub(q, spec.center);
                // Координаты берём по направлению в касательной плоскости, но радиус —
                // как длину хорды |dq|. Иначе планарная проекция на наклонную кривую
                // поверхность завышает площадь примерно как 1/cos(theta).
                let x0 = dot(dq, u);
                let y0 = dot(dq, v);
                let planar = (x0 * x0 + y0 * y0).sqrt();
                let chord = norm3(dq);
                let scale = if planar > 1e-12 { chord / planar } else { 0.0 };
                let px = (cr * x0 + sr * y0) * scale;
                let py = (-sr * x0 + cr * y0) * scale;
                let inside = match spec.shape.as_str() {
                    "circle" => {
                        let r = spec
                            .d_mm
                            .ok_or_else(|| FemError::InvalidElectrode("circle requires d_mm".into()))?
                            / 2.0;
                        px * px + py * py <= r * r
                    }
                    "rect" | "square" => {
                        let w = spec
                            .w_mm
                            .ok_or_else(|| FemError::InvalidElectrode("rect requires w_mm".into()))?;
                        let h = spec
                            .h_mm
                            .ok_or_else(|| FemError::InvalidElectrode("rect requires h_mm".into()))?;
                        px.abs() <= w / 2.0 && py.abs() <= h / 2.0
                    }
                    "custom" | "mask" => {
                        let (bits, _) = custom_mask.as_ref().unwrap();
                        let m = spec.mask.as_ref().unwrap();
                        let x_origin = -0.5 * m.w as f64 * m.step_mm;
                        let y_origin = -0.5 * m.h as f64 * m.step_mm;
                        let fx = (px - x_origin) / m.step_mm;
                        let fy = (py - y_origin) / m.step_mm;
                        fx >= 0.0 && fy >= 0.0 && {
                            let ix = fx.floor() as usize;
                            let iy = fy.floor() as usize;
                            ix < m.w && iy < m.h && bits[iy * m.w + ix] != 0
                        }
                    }
                    other => {
                        return Err(FemError::InvalidElectrode(format!(
                            "unknown electrode shape {other}"
                        )))
                    }
                };
                total_count += 1;
                if inside {
                    inside_count += 1;
                }
            }
        }
        let frac = inside_count as f64 / total_count as f64;
        if frac >= 0.05 {
            out.push((fi as u32, frac));
        }
    }
    if out.is_empty() {
        return Err(FemError::InvalidElectrode(
            "electrode selection is empty".into(),
        ));
    }
    Ok(out)
}

pub fn select_electrode_faces(
    mesh: &Mesh,
    boundary: &[BoundaryFace],
    spec: &ElectrodeSelectionSpec,
) -> Result<Vec<u32>, FemError> {
    Ok(select_electrode_faces_weighted(mesh, boundary, spec)?
        .into_iter()
        .map(|x| x.0)
        .collect())
}

pub struct SpatialGrid {
    min: [f64; 3],
    max: [f64; 3],
    cells: HashMap<usize, Vec<u32>>,
}

impl SpatialGrid {
    pub const N: usize = 64;

    pub fn new(mesh: &Mesh) -> Self {
        let mut min = [f64::INFINITY; 3];
        let mut max = [f64::NEG_INFINITY; 3];
        for p in &mesh.nodes {
            for k in 0..3 {
                min[k] = min[k].min(p[k]);
                max[k] = max[k].max(p[k]);
            }
        }
        let mut cells: HashMap<usize, Vec<u32>> = HashMap::new();
        for (ti, tet) in mesh.tets.iter().enumerate() {
            let mut lo = [usize::MAX; 3];
            let mut hi = [0usize; 3];
            for k in 0..3 {
                let mut a = f64::INFINITY;
                let mut b = f64::NEG_INFINITY;
                for &v in tet {
                    a = a.min(mesh.nodes[v as usize][k]);
                    b = b.max(mesh.nodes[v as usize][k]);
                }
                lo[k] = cell_index(a, min[k], max[k]);
                hi[k] = cell_index(b, min[k], max[k]);
            }
            for iz in lo[2]..=hi[2] {
                for iy in lo[1]..=hi[1] {
                    for ix in lo[0]..=hi[0] {
                        cells
                            .entry(ix + Self::N * (iy + Self::N * iz))
                            .or_default()
                            .push(ti as u32);
                    }
                }
            }
        }
        Self { min, max, cells }
    }

    pub fn bounds(&self) -> ([f64; 3], [f64; 3]) {
        (self.min, self.max)
    }

    pub fn locate(&self, mesh: &Mesh, p: [f64; 3]) -> Option<(usize, [f64; 4])> {
        if p.iter()
            .enumerate()
            .any(|(k, x)| *x < self.min[k] || *x > self.max[k])
        {
            return None;
        }
        let ix = cell_index(p[0], self.min[0], self.max[0]);
        let iy = cell_index(p[1], self.min[1], self.max[1]);
        let iz = cell_index(p[2], self.min[2], self.max[2]);
        let key = ix + Self::N * (iy + Self::N * iz);
        for &ti in self.cells.get(&key)? {
            if let Some(w) = barycentric(mesh, ti as usize, p) {
                return Some((ti as usize, w));
            }
        }
        None
    }

    pub fn nearest_tissue_centroid(
        &self,
        mesh: &Mesh,
        p: [f64; 3],
        tissue_id: u8,
        radius: f64,
    ) -> Option<usize> {
        if p.iter()
            .enumerate()
            .any(|(k, x)| *x < self.min[k] || *x > self.max[k])
        {
            return None;
        }
        let ix = cell_index(p[0], self.min[0], self.max[0]) as isize;
        let iy = cell_index(p[1], self.min[1], self.max[1]) as isize;
        let iz = cell_index(p[2], self.min[2], self.max[2]) as isize;
        let n = Self::N as isize;
        let r2 = radius * radius;
        let mut best = (f64::INFINITY, None);
        for dz in -1..=1isize {
            for dy in -1..=1isize {
                for dx in -1..=1isize {
                    let x = ix + dx;
                    let y = iy + dy;
                    let z = iz + dz;
                    if x < 0 || y < 0 || z < 0 || x >= n || y >= n || z >= n {
                        continue;
                    }
                    let key = (x + n * (y + n * z)) as usize;
                    for &ti in self.cells.get(&key).into_iter().flatten() {
                        let ti = ti as usize;
                        if mesh.tet_tissue[ti] != tissue_id {
                            continue;
                        }
                        let tet = mesh.tets[ti];
                        let mut c = [0.0; 3];
                        for &vi in &tet {
                            for k in 0..3 {
                                c[k] += mesh.nodes[vi as usize][k] * 0.25;
                            }
                        }
                        let d2 = (c[0] - p[0]).powi(2) + (c[1] - p[1]).powi(2) + (c[2] - p[2]).powi(2);
                        if d2 < best.0 {
                            best = (d2, Some(ti));
                        }
                    }
                }
            }
        }
        if best.0 <= r2 { best.1 } else { None }
    }
}

fn cell_index(x: f64, min: f64, max: f64) -> usize {
    let n = SpatialGrid::N as f64;
    let t = if max > min {
        (x - min) / (max - min)
    } else {
        0.0
    };
    (t * n).floor().clamp(0.0, n - 1.0) as usize
}

fn barycentric(mesh: &Mesh, ti: usize, p: [f64; 3]) -> Option<[f64; 4]> {
    let tet = mesh.tets[ti];
    let x0 = mesh.nodes[tet[0] as usize];
    let x1 = mesh.nodes[tet[1] as usize];
    let x2 = mesh.nodes[tet[2] as usize];
    let x3 = mesh.nodes[tet[3] as usize];
    let m = [
        [x1[0] - x0[0], x2[0] - x0[0], x3[0] - x0[0]],
        [x1[1] - x0[1], x2[1] - x0[1], x3[1] - x0[1]],
        [x1[2] - x0[2], x2[2] - x0[2], x3[2] - x0[2]],
    ];
    let (inv, det) = inverse3(m);
    if det.abs() < 1e-15 {
        return None;
    }
    let d = [p[0] - x0[0], p[1] - x0[1], p[2] - x0[2]];
    let mut l = [0.0; 3];
    for i in 0..3 {
        l[i] = inv[i][0] * d[0] + inv[i][1] * d[1] + inv[i][2] * d[2];
    }
    let w = [1.0 - l[0] - l[1] - l[2], l[0], l[1], l[2]];
    if w.iter().all(|&x| x >= -1e-9 && x <= 1.0 + 1e-9) {
        Some(w)
    } else {
        None
    }
}

pub const NO_TET: u32 = u32::MAX;

fn tet_centroid(mesh: &Mesh, ti: usize) -> [f64; 3] {
    let tet = mesh.tets[ti];
    let mut c = [0.0; 3];
    for &vi in &tet {
        for k in 0..3 {
            c[k] += mesh.nodes[vi as usize][k] * 0.25;
        }
    }
    c
}

/// Maps each point to the tetrahedron of that ROI with the nearest centroid.
pub fn roi_point_tets(mesh: &Mesh, tet_roi: &[u16], xyz: &[f64], roi_id: u16) -> Vec<u32> {
    let roi_tets: Vec<(u32, [f64; 3])> = mesh
        .tets
        .iter()
        .enumerate()
        .filter(|(ti, _)| tet_roi[*ti] == roi_id)
        .map(|(ti, _)| (ti as u32, tet_centroid(mesh, ti)))
        .collect();
    let mut out = vec![NO_TET; xyz.len() / 3];
    for i in 0..xyz.len() / 3 {
        let p = [xyz[i * 3], xyz[i * 3 + 1], xyz[i * 3 + 2]];
        let mut best = f64::INFINITY;
        let mut best_ti = NO_TET;
        for &(ti, c) in &roi_tets {
            let (dx, dy, dz) = (c[0] - p[0], c[1] - p[1], c[2] - p[2]);
            let d2 = dx * dx + dy * dy + dz * dz;
            if d2 < best {
                best = d2;
                best_ti = ti;
            }
        }
        out[i] = best_ti;
    }
    out
}

/// Samples tetrahedron centroids as stride-4 records [tissue_id, phi, |E|, |J|].
pub fn sample_tets(mesh: &Mesh, solution: &Solution, tets: &[u32]) -> Vec<f32> {
    let mut out = vec![f32::NAN; tets.len() * 4];
    for (i, &ti) in tets.iter().enumerate() {
        let ti = ti as usize;
        if ti >= mesh.tets.len() {
            continue;
        }
        let c = tet_centroid(mesh, ti);
        let s = sample_at_tet(mesh, solution, ti, c);
        out[i * 4..i * 4 + 4].copy_from_slice(&s[..4]);
    }
    out
}

/// Samples tetrahedron centroids as stride-5 records [tissue_id, phi, |E|, |J|, E_n].
pub fn sample_tets_en(mesh: &Mesh, solution: &Solution, tets: &[u32], normals: &[f32]) -> Vec<f32> {
    assert_eq!(normals.len(), tets.len() * 3);
    let mut out = vec![f32::NAN; tets.len() * 5];
    for (i, &ti) in tets.iter().enumerate() {
        let ti = ti as usize;
        if ti >= mesh.tets.len() {
            continue;
        }
        let c = tet_centroid(mesh, ti);
        let s = sample_at_tet(mesh, solution, ti, c);
        let e = solution.e_tet[ti];
        let en = -(e[0] * (normals[i * 3] as f64) + e[1] * (normals[i * 3 + 1] as f64) + e[2] * (normals[i * 3 + 2] as f64)) as f32;
        out[i * 5..i * 5 + 4].copy_from_slice(&s[..4]);
        out[i * 5 + 4] = en;
    }
    out
}


#[derive(Clone, Copy, Debug)]
pub struct PreparedTissuePoint {
    pub tet: u32,
    pub weights: [f64; 4],
    pub normal: [f64; 3],
}

/// Resolves tissue-aware sampling tetrahedra and barycentric weights once per surface.
pub fn prepare_tissue_points(
    mesh: &Mesh,
    grid: &SpatialGrid,
    xyz: &[f64],
    normals: &[f64],
    tissue_id: u8,
    offsets: &[f64],
    max_fallback_mm: f64,
) -> Vec<PreparedTissuePoint> {
    let n = xyz.len() / 3;
    let mut out = vec![
        PreparedTissuePoint {
            tet: NO_TET,
            weights: [0.0; 4],
            normal: [0.0; 3],
        };
        n
    ];
    for i in 0..n {
        let p0 = [xyz[i * 3], xyz[i * 3 + 1], xyz[i * 3 + 2]];
        let no = [normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]];
        out[i].normal = no;
        let mut chosen = None;
        for &t in offsets {
            let p = [p0[0] - t * no[0], p0[1] - t * no[1], p0[2] - t * no[2]];
            if let Some((ti, _)) = grid.locate(mesh, p) {
                if mesh.tet_tissue[ti] == tissue_id {
                    chosen = Some((ti, p));
                    break;
                }
            }
        }
        if chosen.is_none() {
            if let Some(ti) = grid.nearest_tissue_centroid(mesh, p0, tissue_id, max_fallback_mm) {
                chosen = Some((ti, tet_centroid(mesh, ti)));
            }
        }
        if let Some((ti, p)) = chosen {
            out[i].tet = ti as u32;
            out[i].weights = barycentric(mesh, ti, p).unwrap_or([0.25; 4]);
        }
    }
    out
}

/// Samples prepared cortical points as stride-5 records [tissue_id, phi, |E|, |J|, E_n].
pub fn sample_prepared_tissue_points(
    mesh: &Mesh,
    solution: &Solution,
    prepared: &[PreparedTissuePoint],
) -> Vec<f32> {
    let mut out = vec![f32::NAN; prepared.len() * 5];
    for (i, pp) in prepared.iter().enumerate() {
        if pp.tet == NO_TET || pp.tet as usize >= mesh.tets.len() {
            continue;
        }
        let ti = pp.tet as usize;
        let tet = mesh.tets[ti];
        let mut phi = 0.0;
        for a in 0..4 {
            phi += pp.weights[a] * solution.phi[tet[a] as usize];
        }
        let e = solution.e_tet[ti];
        let em = (e[0] * e[0] + e[1] * e[1] + e[2] * e[2]).sqrt();
        let jm = mesh.tet_sigma[ti] * em;
        let no = pp.normal;
        let en = -(((e[0] as f32) as f64) * no[0] + ((e[1] as f32) as f64) * no[1] + ((e[2] as f32) as f64) * no[2]) as f32;
        let o = i * 5;
        out[o] = mesh.tet_tissue[ti] as f32;
        out[o + 1] = phi as f32;
        out[o + 2] = em as f32;
        out[o + 3] = jm as f32;
        out[o + 4] = en;
    }
    out
}

pub fn sample_point_in_mesh(
    mesh: &Mesh,
    grid: &SpatialGrid,
    solution: &Solution,
    x: f64,
    y: f64,
    z: f64,
) -> [f32; 8] {
    let mut out = [f32::NAN; 8];
    if let Some((ti, w)) = grid.locate(mesh, [x, y, z]) {
        let tet = mesh.tets[ti];
        let mut phi = 0.0;
        for a in 0..4 {
            phi += w[a] * solution.phi[tet[a] as usize];
        }
        let e = solution.e_tet[ti];
        let sigma = mesh.tet_sigma[ti];
        let em = (e[0] * e[0] + e[1] * e[1] + e[2] * e[2]).sqrt();
        let jm = sigma * em;
        out = [
            mesh.tet_tissue[ti] as f32,
            phi as f32,
            em as f32,
            jm as f32,
            e[0] as f32,
            e[1] as f32,
            e[2] as f32,
            0.0,
        ];
    }
    out
}

pub fn sample_points_in_mesh(
    mesh: &Mesh,
    grid: &SpatialGrid,
    solution: &Solution,
    xyz: &[f64],
    normals: Option<&[f64]>,
) -> Vec<f32> {
    let n = xyz.len() / 3;
    let stride = if normals.is_some() { 5 } else { 4 };
    let mut out = vec![f32::NAN; n * stride];
    for i in 0..n {
        let s = sample_point_in_mesh(mesh, grid, solution, xyz[i * 3], xyz[i * 3 + 1], xyz[i * 3 + 2]);
        let o = i * stride;
        out[o] = s[0];
        out[o + 1] = s[1];
        out[o + 2] = s[2];
        out[o + 3] = s[3];
        if let Some(ns) = normals {
            if s[0].is_finite() {
                let en = -(s[4] as f64 * ns[i * 3] + s[5] as f64 * ns[i * 3 + 1] + s[6] as f64 * ns[i * 3 + 2]);
                out[o + 4] = en as f32;
            }
        }
    }
    out
}

fn sample_at_tet(
    mesh: &Mesh,
    solution: &Solution,
    ti: usize,
    p: [f64; 3],
) -> [f32; 8] {
    let w = barycentric(mesh, ti, p).unwrap_or([0.25; 4]);
    let tet = mesh.tets[ti];
    let mut phi = 0.0;
    for a in 0..4 {
        phi += w[a] * solution.phi[tet[a] as usize];
    }
    let e = solution.e_tet[ti];
    let sigma = mesh.tet_sigma[ti];
    let em = (e[0] * e[0] + e[1] * e[1] + e[2] * e[2]).sqrt();
    let out = [
        mesh.tet_tissue[ti] as f32,
        phi as f32,
        em as f32,
        (sigma * em) as f32,
        e[0] as f32,
        e[1] as f32,
        e[2] as f32,
        0.0,
    ];
    out
}

/// Batch cortical sampling with tissue-aware inward fallbacks.
/// For each base point tries p - t*n over `offsets`, accepts the first tet of
/// `tissue_id`, then falls back to the nearest centroid tet of that tissue.
pub fn sample_points_in_tissue(
    mesh: &Mesh,
    grid: &SpatialGrid,
    solution: &Solution,
    xyz: &[f64],
    normals: &[f64],
    tissue_id: u8,
    offsets: &[f64],
    max_fallback_mm: f64,
) -> Vec<f32> {
    let full = sample_points_in_tissue_full(mesh, grid, solution, xyz, normals, tissue_id, offsets, max_fallback_mm);
    let n = xyz.len() / 3;
    let mut out = vec![f32::NAN; n * 5];
    for i in 0..n {
        out[i * 5..i * 5 + 5].copy_from_slice(&full[i * 8..i * 8 + 5]);
    }
    out
}

pub fn sample_points_in_tissue_full(
    mesh: &Mesh,
    grid: &SpatialGrid,
    solution: &Solution,
    xyz: &[f64],
    normals: &[f64],
    tissue_id: u8,
    offsets: &[f64],
    max_fallback_mm: f64,
) -> Vec<f32> {
    let n = xyz.len() / 3;
    let mut out = vec![f32::NAN; n * 8];
    for i in 0..n {
        let p0 = [xyz[i * 3], xyz[i * 3 + 1], xyz[i * 3 + 2]];
        let no = [normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2]];
        let mut chosen = None;
        for &t in offsets {
            let p = [p0[0] - t * no[0], p0[1] - t * no[1], p0[2] - t * no[2]];
            if let Some((ti, _)) = grid.locate(mesh, p) {
                if mesh.tet_tissue[ti] == tissue_id {
                    chosen = Some((ti, p));
                    break;
                }
            }
        }
        if chosen.is_none() {
            if let Some(ti) = grid.nearest_tissue_centroid(mesh, p0, tissue_id, max_fallback_mm) {
                let tet = mesh.tets[ti];
                let mut c = [0.0; 3];
                for &vi in &tet {
                    for k in 0..3 {
                        c[k] += mesh.nodes[vi as usize][k] * 0.25;
                    }
                }
                chosen = Some((ti, c));
            }
        }
        if let Some((ti, p)) = chosen {
            let s = sample_at_tet(mesh, solution, ti, p);
            let o = i * 8;
            out[o] = s[0];
            out[o + 1] = s[1];
            out[o + 2] = s[2];
            out[o + 3] = s[3];
            out[o + 4] = -((s[4] as f64) * no[0] + (s[5] as f64) * no[1] + (s[6] as f64) * no[2]) as f32;
            out[o + 5] = s[4];
            out[o + 6] = s[5];
            out[o + 7] = s[6];
        }
    }
    out
}

pub fn sample_plane_in_mesh(
    mesh: &Mesh,
    grid: &SpatialGrid,
    solution: &Solution,
    axis: usize,
    offset_mm: f64,
    nu: usize,
    nv: usize,
) -> Vec<f32> {
    let mut out = vec![f32::NAN; nu * nv * 4];
    let (min, max) = grid.bounds();
    for iv in 0..nv {
        for iu in 0..nu {
            let fu = if nu > 1 {
                iu as f64 / (nu - 1) as f64
            } else {
                0.0
            };
            let fv = if nv > 1 {
                iv as f64 / (nv - 1) as f64
            } else {
                0.0
            };
            let p = match axis {
                0 => [
                    offset_mm,
                    min[1] + fu * (max[1] - min[1]),
                    min[2] + fv * (max[2] - min[2]),
                ],
                1 => [
                    min[0] + fu * (max[0] - min[0]),
                    offset_mm,
                    min[2] + fv * (max[2] - min[2]),
                ],
                _ => [
                    min[0] + fu * (max[0] - min[0]),
                    min[1] + fv * (max[1] - min[1]),
                    offset_mm,
                ],
            };
            if let Some((ti, w)) = grid.locate(mesh, p) {
                let tet = mesh.tets[ti];
                let mut phi = 0.0;
                for a in 0..4 {
                    phi += w[a] * solution.phi[tet[a] as usize];
                }
                let e = solution.e_tet[ti];
                let em = (e[0] * e[0] + e[1] * e[1] + e[2] * e[2]).sqrt();
                let o = (iv * nu + iu) * 4;
                out[o] = mesh.tet_tissue[ti] as f32;
                out[o + 1] = phi as f32;
                out[o + 2] = em as f32;
                out[o + 3] = mesh.tet_sigma[ti] as f32 * em as f32;
            }
        }
    }
    out
}
