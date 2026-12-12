use crate::Mesh;
use serde::Deserialize;
use std::collections::HashMap;
use std::fmt;
use std::fs;
use std::path::Path;

#[derive(Debug)]
pub enum BinError {
    Io(std::io::Error),
    BadMagic,
    BadHeader(String),
    MissingArray(String),
    BadDtype(String),
    BadShape(String),
    OutOfRange(String),
}

impl fmt::Display for BinError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(e) => write!(f, "io: {e}"),
            Self::BadMagic => write!(f, "bad magic"),
            Self::BadHeader(e) => write!(f, "bad header: {e}"),
            Self::MissingArray(e) => write!(f, "missing array {e}"),
            Self::BadDtype(e) => write!(f, "bad dtype: {e}"),
            Self::BadShape(e) => write!(f, "bad shape: {e}"),
            Self::OutOfRange(e) => write!(f, "array out of range: {e}"),
        }
    }
}

impl std::error::Error for BinError {}
impl From<std::io::Error> for BinError {
    fn from(value: std::io::Error) -> Self {
        Self::Io(value)
    }
}

#[derive(Debug, Deserialize)]
pub struct ArrayDesc {
    pub name: String,
    pub dtype: String,
    pub shape: Vec<usize>,
    pub offset: usize,
}

#[derive(Debug, Deserialize)]
pub struct TissueMeta {
    pub id: u8,
    pub name: String,
    pub sigma: f64,
}

#[derive(Debug, Deserialize)]
pub struct Meta {
    pub tissues: Vec<TissueMeta>,
    #[serde(flatten)]
    pub extra: HashMap<String, serde_json::Value>,
}

#[derive(Debug, Deserialize)]
pub struct Header {
    pub arrays: Vec<ArrayDesc>,
    pub meta: Meta,
}

pub struct StimsimBin {
    pub header: Header,
    raw: Vec<u8>,
}

impl StimsimBin {
    pub fn parse(bytes: &[u8]) -> Result<Self, BinError> {
        if bytes.len() < 12 || &bytes[..8] != b"STIMSIM1" {
            return Err(BinError::BadMagic);
        }
        let len = u32::from_le_bytes(bytes[8..12].try_into().unwrap()) as usize;
        let end = 12usize
            .checked_add(len)
            .ok_or_else(|| BinError::BadHeader("length overflow".into()))?;
        if end > bytes.len() {
            return Err(BinError::BadHeader("header beyond file".into()));
        }
        let header: Header = serde_json::from_slice(&bytes[12..end])
            .map_err(|e| BinError::BadHeader(e.to_string()))?;
        Ok(Self {
            header,
            raw: bytes[end..].to_vec(),
        })
    }

    pub fn open(path: impl AsRef<Path>) -> Result<Self, BinError> {
        Self::parse(&fs::read(path)?)
    }

    fn desc(&self, name: &str, dtype: &str) -> Result<&ArrayDesc, BinError> {
        let d = self
            .header
            .arrays
            .iter()
            .find(|a| a.name == name)
            .ok_or_else(|| BinError::MissingArray(name.to_string()))?;
        if d.dtype != dtype {
            return Err(BinError::BadDtype(format!(
                "{name}: expected {dtype}, got {}",
                d.dtype
            )));
        }
        Ok(d)
    }

    fn slice(&self, d: &ArrayDesc, elem_size: usize) -> Result<&[u8], BinError> {
        let count = d.shape.iter().product::<usize>();
        let bytes = count
            .checked_mul(elem_size)
            .ok_or_else(|| BinError::OutOfRange(d.name.clone()))?;
        let end = d
            .offset
            .checked_add(bytes)
            .ok_or_else(|| BinError::OutOfRange(d.name.clone()))?;
        self.raw
            .get(d.offset..end)
            .ok_or_else(|| BinError::OutOfRange(d.name.clone()))
    }

    pub fn f32_array(&self, name: &str) -> Result<Vec<f32>, BinError> {
        let d = self.desc(name, "f32")?;
        Ok(self
            .slice(d, 4)?
            .chunks_exact(4)
            .map(|x| f32::from_le_bytes(x.try_into().unwrap()))
            .collect())
    }

    pub fn u32_array(&self, name: &str) -> Result<Vec<u32>, BinError> {
        let d = self.desc(name, "u32")?;
        Ok(self
            .slice(d, 4)?
            .chunks_exact(4)
            .map(|x| u32::from_le_bytes(x.try_into().unwrap()))
            .collect())
    }

    pub fn u16_array(&self, name: &str) -> Result<Vec<u16>, BinError> {
        let d = self.desc(name, "u16")?;
        Ok(self
            .slice(d, 2)?
            .chunks_exact(2)
            .map(|x| u16::from_le_bytes(x.try_into().unwrap()))
            .collect())
    }

    pub fn u8_array(&self, name: &str) -> Result<Vec<u8>, BinError> {
        let d = self.desc(name, "u8")?;
        Ok(self.slice(d, 1)?.to_vec())
    }

    pub fn shape(&self, name: &str) -> Result<Vec<usize>, BinError> {
        let d = self
            .header
            .arrays
            .iter()
            .find(|a| a.name == name)
            .ok_or_else(|| BinError::MissingArray(name.to_string()))?;
        Ok(d.shape.clone())
    }

    pub fn mesh(&self) -> Result<Mesh, BinError> {
        let nodes_flat = self.f32_array("nodes")?;
        let tets_flat = self.u32_array("tets")?;
        let tissue = self.u8_array("tet_tissue")?;
        if self.shape("nodes")?.get(1).copied() != Some(3) {
            return Err(BinError::BadShape("nodes must be [N,3]".into()));
        }
        if self.shape("tets")?.get(1).copied() != Some(4) {
            return Err(BinError::BadShape("tets must be [T,4]".into()));
        }
        let sigmas: HashMap<u8, f64> = self
            .header
            .meta
            .tissues
            .iter()
            .map(|t| (t.id, t.sigma))
            .collect();
        let nodes = nodes_flat
            .chunks_exact(3)
            .map(|x| [x[0] as f64, x[1] as f64, x[2] as f64])
            .collect();
        let tets: Vec<[u32; 4]> = tets_flat
            .chunks_exact(4)
            .map(|x| [x[0], x[1], x[2], x[3]])
            .collect();
        if tissue.len() != tets.len() {
            return Err(BinError::BadShape(
                "tet_tissue length differs from tets".into(),
            ));
        }
        let tet_sigma = tissue
            .iter()
            .map(|id| *sigmas.get(id).unwrap_or(&0.0))
            .collect();
        Ok(Mesh {
            nodes,
            tets,
            tet_sigma,
            tet_tissue: tissue,
        })
    }
}
