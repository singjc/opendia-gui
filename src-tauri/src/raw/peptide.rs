//! Peptide masses for typed peptides: monoisotopic precursor m/z and b/y fragment ions.
//! Modifications: UniMod accessions, common names, or a mass delta such as `[+57.0215]`.
use serde_json::{json, Value};

pub const PROTON: f64 = 1.007_276_466_88;
const H2O: f64 = 18.010_564_686_3;
pub const ISOTOPE: f64 = 1.003_354_835;

fn residue(c: char) -> Option<f64> {
    Some(match c {
        'G' => 57.021_463_72, 'A' => 71.037_113_81, 'S' => 87.032_028_40, 'P' => 97.052_763_88, 'V' => 99.068_413_95,
        'T' => 101.047_678_46, 'C' => 103.009_184_51, 'L' | 'I' => 113.084_064_02, 'N' => 114.042_927_44,
        'D' => 115.026_943_03, 'Q' => 128.058_577_51, 'K' => 128.094_963_02, 'E' => 129.042_593_09,
        'M' => 131.040_485_08, 'H' => 137.058_911_86, 'F' => 147.068_413_91, 'R' => 156.101_111_03,
        'Y' => 163.063_328_54, 'W' => 186.079_312_95, 'U' => 150.953_633_4, 'O' => 237.147_726_9,
        _ => return None,
    })
}

fn modification(name: &str) -> Result<f64, String> {
    let n = name.trim();
    if let Ok(v) = n.parse::<f64>() { return Ok(v); }
    let key = n.strip_prefix("UniMod:").or_else(|| n.strip_prefix("UNIMOD:")).unwrap_or(n);
    Ok(match key {
        "1" | "Acetyl" => 42.010_565, "4" | "Carbamidomethyl" => 57.021_464, "5" | "Carbamyl" => 43.005_814,
        "7" | "Deamidated" => 0.984_016, "21" | "Phospho" => 79.966_331, "26" | "Pyro-carbamidomethyl" => 39.994_915,
        "27" | "Glu->pyro-Glu" => -18.010_565, "28" | "Gln->pyro-Glu" => -17.026_549, "35" | "Oxidation" => 15.994_915,
        "121" | "GG" => 114.042_927, "259" | "Label:13C(6)15N(2)" => 8.014_199, "267" | "Label:13C(6)15N(4)" => 10.008_269,
        "737" | "TMT6plex" => 229.162_932, "214" | "iTRAQ4plex" => 144.102_063,
        _ => return Err(format!("Unknown modification \"{n}\". Use a UniMod number or a mass such as [+57.0215].")),
    })
}

/// Residue masses with modifications added; the N-terminal modification goes on the first residue.
pub fn residues(seq: &str) -> Result<Vec<f64>, String> {
    let (mut out, mut nterm) = (Vec::<f64>::new(), 0.0);
    let mut chars = seq.trim().chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '.' | '-' | '_' | ' ' => {}
            '(' | '[' => {
                let close = if c == '(' { ')' } else { ']' };
                let (mut name, mut depth) = (String::new(), 0);
                for d in chars.by_ref() {
                    if d == close && depth == 0 { break; }
                    if d == c { depth += 1; } else if d == close { depth -= 1; }
                    name.push(d);
                }
                let m = modification(&name)?;
                match out.last_mut() { Some(r) => *r += m, None => nterm += m }
            }
            _ => out.push(residue(c.to_ascii_uppercase()).ok_or(format!("Unknown amino acid \"{c}\""))?),
        }
    }
    if out.len() < 2 { return Err("Type a peptide of at least two amino acids".into()); }
    out[0] += nterm;
    Ok(out)
}

pub fn precursor_mz(seq: &str, charge: u8) -> Result<f64, String> {
    let z = charge.max(1) as f64;
    Ok((residues(seq)?.iter().sum::<f64>() + H2O + z * PROTON) / z)
}

/// b and y ions, charge 1, from 3 residues up to length - 1.
pub fn fragments(seq: &str) -> Result<Vec<(String, f64)>, String> {
    let r = residues(seq)?;
    let n = r.len();
    let mut out = Vec::new();
    for i in 3..n {
        out.push((format!("y{i}+"), r[n - i..].iter().sum::<f64>() + H2O + PROTON));
    }
    for i in 3..n {
        out.push((format!("b{i}+"), r[..i].iter().sum::<f64>() + PROTON));
    }
    Ok(out)
}

pub fn describe(seq: &str, charge: u8) -> Result<Value, String> {
    let frags: Vec<Value> = fragments(seq)?.into_iter().map(|(label, mz)| json!({"label": label, "mz": mz})).collect();
    Ok(json!({"sequence": seq.trim(), "charge": charge, "precursorMz": precursor_mz(seq, charge)?, "fragments": frags}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn known_masses() {
        assert!((precursor_mz("PEPTIDE", 2).unwrap() - 400.687_27).abs() < 1e-3);
        assert!((precursor_mz("PEPTIDEK", 1).unwrap() - 928.462_0).abs() < 1e-2);
        let c = precursor_mz("C(UniMod:4)DTDVPFQLK", 2).unwrap();
        assert!((precursor_mz(".(UniMod:26)CDTDVPFQLK", 2).unwrap() - (c - 17.026_549 / 2.0)).abs() < 1e-4);
        let y = fragments("PEPTIDEK").unwrap();
        assert!((y.iter().find(|f| f.0 == "y3+").unwrap().1 - 391.182_3).abs() < 1e-3);
        assert!(residues("PEPXIDE").is_err() && residues("PEP(Foo)TIDE").is_err());
        assert!((precursor_mz("PEPT[+79.966331]IDE", 1).unwrap() - precursor_mz("PEPT(UniMod:21)IDE", 1).unwrap()).abs() < 1e-6);
    }
}
