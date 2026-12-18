use crate::analysis::{
    extract_tissue_surface, node_values_in_tissue, prepare_tissue_points, roi_point_tets as roi_point_tets_core,
    sample_plane_in_mesh, sample_point_in_mesh, sample_points_in_mesh, sample_points_in_tissue,
    sample_prepared_tissue_points, sample_tets as sample_tets_core, sample_tets_en as sample_tets_en_core,
    select_electrode_faces as select_faces_core, surface_normal_component as surface_en_core,
    ElectrodeSelectionSpec, PreparedTissuePoint, SpatialGrid,
};
use crate::fem::{self, CsrMatrix};
use crate::{BoundaryFace, Electrode, Mesh, Solution};
use std::collections::HashMap;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub fn solver_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[wasm_bindgen]
pub struct Solver {
    mesh: Mesh,
    stiffness: CsrMatrix,
    boundary: Vec<BoundaryFace>,
    tissue_surfaces: HashMap<u8, Vec<BoundaryFace>>,
    grid: SpatialGrid,
    solution: Option<Solution>,
    tet_roi: Option<Vec<u16>>,
    tet_functional: Option<Vec<u16>>,
    cortex_prepared: Option<(u8, Vec<PreparedTissuePoint>)>,
}

#[wasm_bindgen]
impl Solver {
    #[wasm_bindgen(constructor)]
    pub fn new(
        nodes: &[f32],
        tets: &[u32],
        tet_tissue: &[u8],
        tissue_sigma: &[f32],
    ) -> Result<Solver, JsError> {
        if nodes.len() % 3 != 0 || tets.len() % 4 != 0 {
            return Err(JsError::new("nodes must be flat [N,3], tets flat [T,4]"));
        }
        if tets.len() / 4 != tet_tissue.len() {
            return Err(JsError::new("tet_tissue length must equal number of tets"));
        }
        let tet_sigma = tet_tissue
            .iter()
            .map(|&id| tissue_sigma.get(id as usize).copied().unwrap_or(0.0) as f64)
            .collect::<Vec<_>>();
        if tet_sigma.iter().any(|&x| !(x > 0.0)) {
            return Err(JsError::new(
                "tissue_sigma must contain positive sigma for every tissue id",
            ));
        }
        let mesh = Mesh {
            nodes: nodes
                .chunks_exact(3)
                .map(|x| [x[0] as f64, x[1] as f64, x[2] as f64])
                .collect(),
            tets: tets
                .chunks_exact(4)
                .map(|x| [x[0], x[1], x[2], x[3]])
                .collect(),
            tet_sigma,
            tet_tissue: tet_tissue.to_vec(),
        };
        let stiffness = fem::assemble(&mesh).map_err(|e| JsError::new(&e.to_string()))?;
        let boundary = fem::extract_boundary_faces(&mesh);
        let mut ids: Vec<u8> = mesh.tet_tissue.clone();
        ids.sort_unstable();
        ids.dedup();
        let tissue_surfaces = ids
            .into_iter()
            .map(|id| (id, extract_tissue_surface(&mesh, id)))
            .collect();
        let grid = SpatialGrid::new(&mesh);
        Ok(Solver {
            mesh,
            stiffness,
            boundary,
            tissue_surfaces,
            grid,
            solution: None,
            tet_roi: None,
            tet_functional: None,
            cortex_prepared: None,
        })
    }

    /// Flat [a,b,c,tet] records for boundary faces.
    pub fn boundary_faces(&self) -> Vec<u32> {
        let mut out = Vec::with_capacity(self.boundary.len() * 4);
        for f in &self.boundary {
            out.extend_from_slice(&f.nodes);
            out.push(f.tet);
        }
        out
    }

    /// Flat triangle indices [a,b,c] of the surface bounding a tissue.
    pub fn tissue_surface(&self, tissue_id: u8) -> Result<Vec<u32>, JsError> {
        let surface = self
            .tissue_surfaces
            .get(&tissue_id)
            .ok_or_else(|| JsError::new("unknown tissue id"))?;
        let mut out = Vec::with_capacity(surface.len() * 3);
        for f in surface {
            out.extend_from_slice(&f.nodes);
        }
        Ok(out)
    }

    pub fn select_electrode_faces(&self, json: &str) -> Result<Vec<u32>, JsError> {
        let spec: ElectrodeSelectionSpec = serde_json::from_str(json)
            .map_err(|e| JsError::new(&format!("bad electrode selection json: {e}")))?;
        select_faces_core(&self.mesh, &self.boundary, &spec)
            .map_err(|e| JsError::new(&e.to_string()))
    }

    /// Flat [face0, fraction0, face1, fraction1, ...] with fractional coverage.
    pub fn select_electrode_faces_weighted(&self, json: &str) -> Result<Vec<f64>, JsError> {
        let spec: ElectrodeSelectionSpec = serde_json::from_str(json)
            .map_err(|e| JsError::new(&format!("bad electrode selection json: {e}")))?;
        let pairs = crate::analysis::select_electrode_faces_weighted(&self.mesh, &self.boundary, &spec)
            .map_err(|e| JsError::new(&e.to_string()))?;
        let mut out = Vec::with_capacity(pairs.len() * 2);
        for (f, w) in pairs {
            out.push(f as f64);
            out.push(w);
        }
        Ok(out)
    }

    pub fn electrode_area(&self, faces: &[u32]) -> f32 {
        faces
            .iter()
            .map(|&fi| fem::face_area_normal(&self.mesh, &self.boundary[fi as usize]).0 as f32)
            .sum()
    }


    /// Area for flat [face0, fraction0, face1, fraction1, ...].
    pub fn electrode_area_weighted(&self, pairs: &[f64]) -> f32 {
        pairs
            .chunks_exact(2)
            .map(|x| fem::face_area_normal(&self.mesh, &self.boundary[x[0] as usize]).0 as f32 * x[1] as f32)
            .sum()
    }

    pub fn solve(&mut self, electrodes_json: &str) -> Result<SolutionOutput, JsError> {
        let electrodes: Vec<Electrode> = serde_json::from_str(electrodes_json)
            .map_err(|e| JsError::new(&format!("bad electrodes json: {e}")))?;
        let solution = fem::solve(
            &self.mesh,
            &self.stiffness,
            &self.boundary,
            &electrodes,
            1e-8,
            20_000,
        )
        .map_err(|e| JsError::new(&e.to_string()))?;
        let output = SolutionOutput::new(&self.mesh, solution.clone());
        self.solution = Some(solution);
        Ok(output)
    }

    /// Runs the solve and returns only [iterations, residual].
    pub fn solve_stats(&mut self, electrodes_json: &str) -> Result<Vec<f64>, JsError> {
        let electrodes: Vec<Electrode> = serde_json::from_str(electrodes_json)
            .map_err(|e| JsError::new(&format!("bad electrodes json: {e}")))?;
        let solution = fem::solve(
            &self.mesh,
            &self.stiffness,
            &self.boundary,
            &electrodes,
            1e-8,
            20_000,
        )
        .map_err(|e| JsError::new(&e.to_string()))?;
        let out = vec![solution.iterations as f64, solution.residual];
        self.solution = Some(solution);
        Ok(out)
    }

    pub fn node_values_in_tissue(&self, tissue_id: u8) -> Result<Vec<f32>, JsError> {
        let solution = self
            .solution
            .as_ref()
            .ok_or_else(|| JsError::new("solve has not been run"))?;
        Ok(node_values_in_tissue(&self.mesh, solution, tissue_id))
    }

    pub fn surface_normal_component(&self, tissue_id: u8) -> Result<Vec<f32>, JsError> {
        let solution = self
            .solution
            .as_ref()
            .ok_or_else(|| JsError::new("solve has not been run"))?;
        let surface = self
            .tissue_surfaces
            .get(&tissue_id)
            .ok_or_else(|| JsError::new("unknown tissue id"))?;
        Ok(surface_en_core(&self.mesh, solution, surface))
    }

    /// [tissue_id, phi, |E|, |J|, Ex, Ey, Ez, roi_id, functional_roi_id], NaN outside the mesh.
    pub fn sample_point(&self, x: f64, y: f64, z: f64) -> Result<Vec<f32>, JsError> {
        let solution = self
            .solution
            .as_ref()
            .ok_or_else(|| JsError::new("solve has not been run"))?;
        let arr = sample_point_in_mesh(&self.mesh, &self.grid, solution, x, y, z);
        let mut out = arr.to_vec();
        if let Some((ti, _)) = self.grid.locate(&self.mesh, [x, y, z]) {
            out[7] = self.tet_roi.as_ref().map(|roi| roi[ti] as f32).unwrap_or(0.0);
            out.push(self.tet_functional.as_ref().map(|roi| roi[ti] as f32).unwrap_or(0.0));
        } else {
            out.push(0.0);
        }
        Ok(out)
    }

    /// Flat triangle indices [a,b,c] of the whole outer boundary.
    pub fn outer_surface(&self) -> Vec<u32> {
        let mut out = Vec::with_capacity(self.boundary.len() * 3);
        for f in &self.boundary {
            out.extend_from_slice(&f.nodes);
        }
        out
    }

    pub fn set_tet_roi(&mut self, tet_roi: &[u16]) -> Result<(), JsError> {
        if tet_roi.len() != self.mesh.tets.len() {
            return Err(JsError::new("tet_roi length must equal number of tets"));
        }
        self.tet_roi = Some(tet_roi.to_vec());
        Ok(())
    }

    pub fn set_tet_functional(&mut self, tet_functional: &[u16]) -> Result<(), JsError> {
        if tet_functional.len() != self.mesh.tets.len() {
            return Err(JsError::new("tet_functional length must equal number of tets"));
        }
        self.tet_functional = Some(tet_functional.to_vec());
        Ok(())
    }

    /// For each ROI id: [roi_id, mean, p95, p99, max], absent ids are NaN.
    pub fn roi_stats_all(&self, quantity: &str) -> Result<Vec<f32>, JsError> {
        let solution = self.solution.as_ref().ok_or_else(|| JsError::new("solve has not been run"))?;
        let roi = self.tet_roi.as_ref().ok_or_else(|| JsError::new("tet_roi is not set"))?;
        let functional_max = self.tet_functional.as_ref().and_then(|x| x.iter().copied().max()).unwrap_or(0) as usize;
        let max_id = (roi.iter().copied().max().unwrap_or(0) as usize).max(functional_max);
        let mut out = vec![f32::NAN; (max_id + 1) * 5];
        let mut vals: Vec<Vec<(f64, f64)>> = vec![Vec::new(); max_id + 1];
        for (ti, tet) in self.mesh.tets.iter().enumerate() {
            let rid = roi[ti] as usize;
            let fid = self.tet_functional.as_ref().map(|x| x[ti] as usize).unwrap_or(0);
            if rid == 0 && fid == 0 { continue; }
            let v0 = self.mesh.nodes[tet[0] as usize];
            let v1 = self.mesh.nodes[tet[1] as usize];
            let v2 = self.mesh.nodes[tet[2] as usize];
            let v3 = self.mesh.nodes[tet[3] as usize];
            // nodes хранятся в мм; для веса важен только относительный объём.
            let a = [v1[0]-v0[0], v1[1]-v0[1], v1[2]-v0[2]];
            let b = [v2[0]-v0[0], v2[1]-v0[1], v2[2]-v0[2]];
            let c = [v3[0]-v0[0], v3[1]-v0[1], v3[2]-v0[2]];
            let cross = [
                a[1]*b[2]-a[2]*b[1],
                a[2]*b[0]-a[0]*b[2],
                a[0]*b[1]-a[1]*b[0],
            ];
            let vol = (cross[0]*c[0]+cross[1]*c[1]+cross[2]*c[2]).abs()/6.0;
            let e = solution.e_tet[ti];
            let em = (e[0]*e[0]+e[1]*e[1]+e[2]*e[2]).sqrt();
            let val = if quantity == "J" { em * self.mesh.tet_sigma[ti] } else { em };
            if rid != 0 { vals[rid].push((val, vol)); }
            if fid != 0 && fid != rid { vals[fid].push((val, vol)); }
        }
        for rid in 1..=max_id {
            let items = &mut vals[rid];
            if items.is_empty() { continue; }
            let sw: f64 = items.iter().map(|x| x.1).sum();
            let mean = items.iter().map(|x| x.0*x.1).sum::<f64>()/sw;
            items.sort_by(|a,b| a.0.partial_cmp(&b.0).unwrap());
            let q = |items: &[(f64,f64)], qq: f64| {
                let target=qq*sw; let mut acc=0.0;
                for &(v,w) in items.iter() { acc+=w; if acc>=target { return v; } }
                items.last().map(|x| x.0).unwrap_or(0.0)
            };
            let p95=q(items,0.95);
            let p99=q(items,0.99);
            let maxv=items.last().map(|x| x.0).unwrap_or(0.0);
            let o=rid*5;
            out[o]=rid as f32; out[o+1]=mean as f32; out[o+2]=p95 as f32; out[o+3]=p99 as f32; out[o+4]=maxv as f32;
        }
        Ok(out)
    }

    /// N records [tissue_id, phi, |E|, |J|], NaN outside the mesh.
    pub fn sample_points(&self, xyz: &[f64]) -> Result<Vec<f32>, JsError> {
        let solution = self
            .solution
            .as_ref()
            .ok_or_else(|| JsError::new("solve has not been run"))?;
        if xyz.len() % 3 != 0 {
            return Err(JsError::new("xyz length must be divisible by 3"));
        }
        Ok(sample_points_in_mesh(&self.mesh, &self.grid, solution, xyz, None))
    }

    /// One ROI tetrahedron index per point, or NO_TET when the ROI is absent.
    pub fn roi_point_tets(&self, xyz: &[f64], roi_id: u16) -> Result<Vec<u32>, JsError> {
        if xyz.len() % 3 != 0 {
            return Err(JsError::new("xyz length must be divisible by 3"));
        }
        let roi = self.tet_roi.as_ref().ok_or_else(|| JsError::new("tet_roi is not set"))?;
        Ok(roi_point_tets_core(&self.mesh, roi, xyz, roi_id))
    }

    /// N records [tissue_id, phi, |E|, |J|] for tetrahedron centroids.
    pub fn sample_tets(&self, tets: &[u32]) -> Result<Vec<f32>, JsError> {
        let solution = self
            .solution
            .as_ref()
            .ok_or_else(|| JsError::new("solve has not been run"))?;
        Ok(sample_tets_core(&self.mesh, solution, tets))
    }

    /// N records [tissue_id, phi, |E|, |J|, E_n] for tetrahedron centroids.
    pub fn sample_tets_en(&self, tets: &[u32], normals: &[f32]) -> Result<Vec<f32>, JsError> {
        let solution = self
            .solution
            .as_ref()
            .ok_or_else(|| JsError::new("solve has not been run"))?;
        if normals.len() != tets.len() * 3 {
            return Err(JsError::new("normals length must equal tets length times 3"));
        }
        Ok(sample_tets_en_core(&self.mesh, solution, tets, normals))
    }

    /// N records [tissue_id, phi, |E|, |J|, E_n] for supplied unit normals.
    pub fn sample_points_en(&self, xyz: &[f64], normals: &[f64]) -> Result<Vec<f32>, JsError> {
        let solution = self
            .solution
            .as_ref()
            .ok_or_else(|| JsError::new("solve has not been run"))?;
        if xyz.len() % 3 != 0 || normals.len() != xyz.len() {
            return Err(JsError::new("xyz and normals must both be flat [N,3]"));
        }
        Ok(sample_points_in_mesh(&self.mesh, &self.grid, solution, xyz, Some(normals)))
    }

    /// Tissue-aware cortical samples with tetrahedra prepared once per surface.
    pub fn sample_cortex(&mut self, xyz: &[f64], normals: &[f64], tissue_id: u8) -> Result<Vec<f32>, JsError> {
        let solution = self
            .solution
            .as_ref()
            .ok_or_else(|| JsError::new("solve has not been run"))?;
        if xyz.len() % 3 != 0 || normals.len() != xyz.len() {
            return Err(JsError::new("xyz and normals must both be flat [N,3]"));
        }
        let n = xyz.len() / 3;
        let stale = match &self.cortex_prepared {
            Some((id, prepared)) => *id != tissue_id || prepared.len() != n,
            None => true,
        };
        if stale {
            let prepared = prepare_tissue_points(
                &self.mesh,
                &self.grid,
                xyz,
                normals,
                tissue_id,
                &[1.0, 0.5, 1.5, 2.0, 3.0],
                4.0,
            );
            self.cortex_prepared = Some((tissue_id, prepared));
        }
        let prepared = &self.cortex_prepared.as_ref().unwrap().1;
        Ok(sample_prepared_tissue_points(&self.mesh, solution, prepared))
    }

    /// Tissue-aware cortical batch samples, N records [tissue, phi, |E|, |J|, E_n].
    pub fn sample_points_in_tissue(&self, xyz: &[f64], normals: &[f64], tissue_id: u8) -> Result<Vec<f32>, JsError> {
        let solution = self
            .solution
            .as_ref()
            .ok_or_else(|| JsError::new("solve has not been run"))?;
        if xyz.len() % 3 != 0 || normals.len() != xyz.len() {
            return Err(JsError::new("xyz and normals must both be flat [N,3]"));
        }
        let offsets = [1.0, 0.5, 1.5, 2.0, 3.0];
        Ok(sample_points_in_tissue(
            &self.mesh,
            &self.grid,
            solution,
            xyz,
            normals,
            tissue_id,
            &offsets,
            4.0,
        ))
    }

    /// nu*nv records [tissue_id, phi, |E|, |J|].
    pub fn sample_plane(
        &self,
        axis: usize,
        offset_mm: f64,
        nu: usize,
        nv: usize,
    ) -> Result<Vec<f32>, JsError> {
        let solution = self
            .solution
            .as_ref()
            .ok_or_else(|| JsError::new("solve has not been run"))?;
        Ok(sample_plane_in_mesh(
            &self.mesh, &self.grid, solution, axis, offset_mm, nu, nv,
        ))
    }
}

#[wasm_bindgen]
pub struct SolutionOutput {
    phi: Vec<f32>,
    e_node_mag: Vec<f32>,
    j_node_mag: Vec<f32>,
    e_tet: Vec<f32>,
    electrode_u: Vec<f32>,
    iterations: usize,
    residual: f64,
}

impl SolutionOutput {
    fn new(mesh: &Mesh, solution: Solution) -> Self {
        let e_node = fem::node_average(mesh, &solution.e_tet, None);
        let j_tet = fem::j_tet(mesh, &solution.e_tet);
        let j_node = fem::node_average(mesh, &j_tet, None);
        let mag = |x: &[f64; 3]| (x[0] * x[0] + x[1] * x[1] + x[2] * x[2]).sqrt() as f32;
        Self {
            phi: solution.phi.iter().map(|&x| x as f32).collect(),
            e_node_mag: e_node.iter().map(mag).collect(),
            j_node_mag: j_node.iter().map(mag).collect(),
            e_tet: solution.e_tet.iter().flatten().map(|&x| x as f32).collect(),
            electrode_u: solution.electrode_u.iter().map(|&x| x as f32).collect(),
            iterations: solution.iterations,
            residual: solution.residual,
        }
    }
}

#[wasm_bindgen]
impl SolutionOutput {
    pub fn phi(&self) -> Vec<f32> {
        self.phi.clone()
    }
    pub fn e_node_mag(&self) -> Vec<f32> {
        self.e_node_mag.clone()
    }
    pub fn j_node_mag(&self) -> Vec<f32> {
        self.j_node_mag.clone()
    }
    pub fn e_tet(&self) -> Vec<f32> {
        self.e_tet.clone()
    }
    pub fn electrode_u(&self) -> Vec<f32> {
        self.electrode_u.clone()
    }
    pub fn iterations(&self) -> usize {
        self.iterations
    }
    pub fn residual(&self) -> f64 {
        self.residual
    }
}
