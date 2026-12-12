use crate::analysis::{
    extract_tissue_surface, node_values_in_tissue, sample_plane_in_mesh, sample_point_in_mesh,
    sample_points_in_mesh,
    select_electrode_faces as select_faces_core, surface_normal_component as surface_en_core,
    ElectrodeSelectionSpec, SpatialGrid,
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

    pub fn electrode_area(&self, faces: &[u32]) -> f32 {
        faces
            .iter()
            .map(|&fi| fem::face_area_normal(&self.mesh, &self.boundary[fi as usize]).0 as f32)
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

    /// [tissue_id, phi, |E|, |J|, Ex, Ey, Ez], NaN outside the mesh.
    pub fn sample_point(&self, x: f64, y: f64, z: f64) -> Result<Vec<f32>, JsError> {
        let solution = self
            .solution
            .as_ref()
            .ok_or_else(|| JsError::new("solve has not been run"))?;
        Ok(sample_point_in_mesh(&self.mesh, &self.grid, solution, x, y, z)[..7].to_vec())
    }

    /// Flat triangle indices [a,b,c] of the whole outer boundary.
    pub fn outer_surface(&self) -> Vec<u32> {
        let mut out = Vec::with_capacity(self.boundary.len() * 3);
        for f in &self.boundary {
            out.extend_from_slice(&f.nodes);
        }
        out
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
