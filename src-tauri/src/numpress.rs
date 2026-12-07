//! Bounded, safe MS-Numpress decoding for OpenMS Parquet trace arrays.
//!
//! Format specification: ms-numpress/ms-numpress (BSD-3-Clause / Apache-2.0).
//! The encoded fixed point is big-endian f64; the first two linear predictors
//! are little-endian u32; integer residuals are packed high-nibble first.
//! This is an independent minimal decoder, not a copy of upstream code.

/// Upper bound against corrupt input. Profile spectra in raw mzML files can hold millions of points;
/// trace arrays have their own smaller limit in `traces.rs`.
const MAX_POINTS: usize = 50_000_000;

fn fixed_point(input: &[u8]) -> Result<f64, String> {
    if input.len() < 8 {
        return Err("Truncated Numpress fixed point".into());
    }
    let value = f64::from_be_bytes(input[..8].try_into().unwrap());
    if !value.is_finite() || value <= 0.0 {
        return Err("Invalid Numpress fixed point".into());
    }
    Ok(value)
}

struct Nibbles<'a> {
    bytes: &'a [u8],
    pos: usize,
}
impl Nibbles<'_> {
    fn next(&mut self) -> Option<u8> {
        if self.pos / 2 >= self.bytes.len() {
            return None;
        }
        let byte = self.bytes[self.pos / 2];
        let value = if self.pos % 2 == 0 {
            byte >> 4
        } else {
            byte & 15
        };
        self.pos += 1;
        Some(value)
    }
    fn padded(&self) -> bool {
        self.pos + 1 == self.bytes.len() * 2 && self.bytes.last().is_some_and(|b| b & 15 == 0)
    }
    fn integer(&mut self) -> Result<u32, String> {
        let head = self.next().ok_or("Truncated Numpress integer header")? as usize;
        let leading = if head <= 8 { head } else { head - 8 };
        let remaining = 8 - leading;
        let mut result = if head > 8 {
            u32::MAX << (remaining * 4)
        } else {
            0
        };
        for index in 0..remaining {
            let nibble = self.next().ok_or("Truncated Numpress integer payload")?;
            result |= (nibble as u32) << (index * 4);
        }
        Ok(result)
    }
}

pub(super) fn decode(input: &[u8], kind: u8) -> Result<Vec<f64>, String> {
    let mut output = Vec::new();
    match kind {
        2 => {
            // Linear-prediction encoding.
            if input.len() == 8 {
                return Ok(output);
            }
            if input.len() < 12 || (input.len() > 12 && input.len() < 16) {
                return Err("Truncated Numpress linear predictor".into());
            }
            let scale = fixed_point(input)?;
            let mut prev2 = u32::from_le_bytes(input[8..12].try_into().unwrap()) as i64;
            output.push(prev2 as f64 / scale);
            if input.len() == 12 {
                return Ok(output);
            }
            let mut prev1 = u32::from_le_bytes(input[12..16].try_into().unwrap()) as i64;
            output.push(prev1 as f64 / scale);
            let mut nibbles = Nibbles {
                bytes: &input[16..],
                pos: 0,
            };
            while nibbles.pos < nibbles.bytes.len() * 2 {
                if nibbles.padded() {
                    break;
                }
                if output.len() >= MAX_POINTS {
                    return Err("Numpress array exceeds 50 million points".into());
                }
                let diff = nibbles.integer()? as i32 as i64;
                let extrapolated = prev1
                    .checked_mul(2)
                    .and_then(|v| v.checked_sub(prev2))
                    .ok_or("Numpress linear predictor overflow")?;
                let next = extrapolated
                    .checked_add(diff)
                    .ok_or("Numpress linear residual overflow")?;
                output.push(next as f64 / scale);
                prev2 = prev1;
                prev1 = next;
            }
        }
        3 => {
            // SLOF logarithmic quantisation.
            let scale = fixed_point(input)?;
            if (input.len() - 8) % 2 != 0 {
                return Err("Truncated Numpress SLOF payload".into());
            }
            if (input.len() - 8) / 2 > MAX_POINTS {
                return Err("Numpress array exceeds 50 million points".into());
            }
            for bytes in input[8..].chunks_exact(2) {
                output.push(((u16::from_le_bytes([bytes[0], bytes[1]]) as f64) / scale).exp_m1());
            }
        }
        4 => {
            // PIC positive integer compression.
            let mut nibbles = Nibbles {
                bytes: input,
                pos: 0,
            };
            while nibbles.pos < input.len() * 2 {
                if nibbles.padded() {
                    break;
                }
                if output.len() >= MAX_POINTS {
                    return Err("Numpress array exceeds 50 million points".into());
                }
                output.push(nibbles.integer()? as f64);
            }
        }
        _ => return Err(format!("Unsupported Numpress variant {kind}")),
    }
    if !output.iter().all(|value| value.is_finite()) {
        return Err("Non-finite Numpress trace value".into());
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn linear_zero_residual_and_padding() {
        let mut input = 100.0_f64.to_be_bytes().to_vec();
        input.extend_from_slice(&1000_u32.to_le_bytes());
        input.extend_from_slice(&2000_u32.to_le_bytes());
        input.push(0x80); // one zero residual plus padding
        assert_eq!(decode(&input, 2).unwrap(), vec![10., 20., 30.]);
    }
    #[test]
    fn linear_negative_residual_uses_sign_extension() {
        let mut input = 100.0_f64.to_be_bytes().to_vec();
        input.extend_from_slice(&1000_u32.to_le_bytes());
        input.extend_from_slice(&2000_u32.to_le_bytes());
        input.extend_from_slice(&[0xec, 0x90]); // signed -100 residual, then padding
        assert_eq!(decode(&input, 2).unwrap(), vec![10., 20., 29.]);
    }
    #[test]
    fn pic_integers_and_padding() {
        assert_eq!(decode(&[0x87, 0x17, 0x20], 4).unwrap(), vec![0., 1., 2.]);
        assert!(decode(&[0x60], 4).is_err()); // truncated nonzero integer
    }
    #[test]
    fn slof_quantisation() {
        let mut data = 100.0_f64.to_be_bytes().to_vec();
        data.extend_from_slice(&0_u16.to_le_bytes());
        data.extend_from_slice(&69_u16.to_le_bytes());
        let decoded = decode(&data, 3).unwrap();
        assert_eq!(decoded[0], 0.);
        assert!((decoded[1] - 1.).abs() < 0.02);
        assert!(decode(&data[..9], 3).is_err());
    }
    #[test]
    fn rejects_corruption_and_overflow() {
        assert!(decode(&[0; 8], 2).is_ok()); // empty linear payload
        assert!(decode(&[0; 7], 2).is_err());
        assert!(decode(&[0; 8], 3).is_err());
        assert!(decode(&[0x00], 4).is_err());
    }
}
