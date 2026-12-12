use serde::{Deserialize, Serialize};

pub mod analysis;
pub mod binio;
pub mod fem;
#[cfg(feature = "wasm")]
pub mod wasm;

#[derive(Clone, Debug)]
pub struct Mesh {
    pub nodes: Vec<[f64; 3]>,
    pub tets: Vec<[u32; 4]>,
    pub tet_sigma: Vec<f64>,
    pub tet_tissue: Vec<u8>,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct BoundaryFace {
    pub nodes: [u32; 3],
    pub tet: u32,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub enum ElectrodeBc {
    NeumannUniform,
    Cem { z_ohm_m2: f64 },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Electrode {
    pub faces: Vec<u32>,
    #[serde(default)]
    pub weights: Option<Vec<f64>>,
    pub current_a: f64,
    pub bc: ElectrodeBc,
}

#[derive(Clone, Debug)]
pub struct Solution {
    pub phi: Vec<f64>,
    pub e_tet: Vec<[f64; 3]>,
    pub electrode_u: Vec<f64>,
    pub iterations: usize,
    pub residual: f64,
}

pub use fem::{
    assemble, extract_boundary_faces, face_normal_component, j_tet, node_average, roi_stats, solve,
};
