use aes_gcm::{
    Aes256Gcm, KeyInit,
    aead::{Aead, Payload},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use pbkdf2::pbkdf2_hmac;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

pub type SafeResult<T> = Result<T, &'static str>;
const ITERATIONS: u32 = 600_000;

#[derive(Clone)]
pub struct Crypto {
    key: Zeroizing<[u8; 32]>,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct PasswordHash {
    pub salt: String,
    pub digest: String,
}

pub fn random_token() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    hex(&bytes)
}
pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
pub fn token_hash(token: &str) -> String {
    hex(&Sha256::digest(token.as_bytes()))
}

impl Crypto {
    pub fn new(key: [u8; 32]) -> Self {
        Self {
            key: Zeroizing::new(key),
        }
    }
    pub fn load(identity: &str) -> SafeResult<Self> {
        if let Ok(encoded) = std::env::var("MINISHARE_MASTER_KEY") {
            let key = Zeroizing::new(
                STANDARD
                    .decode(encoded)
                    .map_err(|_| "Invalid master key encoding")?,
            );
            let bytes: [u8; 32] = key
                .as_slice()
                .try_into()
                .map_err(|_| "Master key must be 32 bytes")?;
            return Ok(Self::new(bytes));
        }
        #[cfg(windows)]
        {
            let entry = keyring::Entry::new("MiniShareMega/RustBackend/v1", identity)
                .map_err(|_| "Windows credential store unavailable")?;
            let bytes = match entry.get_secret() {
                Ok(secret) => Zeroizing::new(secret),
                Err(keyring::Error::NoEntry) => {
                    let mut key = Zeroizing::new(vec![0u8; 32]);
                    rand::thread_rng().fill_bytes(&mut key);
                    entry
                        .set_secret(&key)
                        .map_err(|_| "Could not save backend key in Windows credential store")?;
                    key
                }
                Err(_) => return Err("Could not read backend key from Windows credential store"),
            };
            Ok(Self::new(
                bytes
                    .as_slice()
                    .try_into()
                    .map_err(|_| "Invalid stored backend key")?,
            ))
        }
        #[cfg(not(windows))]
        {
            let _ = identity;
            Err("Set MINISHARE_MASTER_KEY through the private host secret store")
        }
    }
    pub fn seal<T: Serialize>(&self, context: &str, value: &T) -> SafeResult<String> {
        let plaintext =
            Zeroizing::new(serde_json::to_vec(value).map_err(|_| "Could not encode private data")?);
        let cipher =
            Aes256Gcm::new_from_slice(self.key.as_ref()).map_err(|_| "Encryption unavailable")?;
        let mut nonce = [0u8; 12];
        rand::thread_rng().fill_bytes(&mut nonce);
        let encrypted = cipher
            .encrypt(
                (&nonce).into(),
                Payload {
                    msg: &plaintext,
                    aad: context.as_bytes(),
                },
            )
            .map_err(|_| "Could not protect private data")?;
        Ok(format!(
            "v1.{}.{}",
            STANDARD.encode(nonce),
            STANDARD.encode(encrypted)
        ))
    }
    pub fn open<T: for<'a> Deserialize<'a>>(&self, context: &str, value: &str) -> SafeResult<T> {
        let parts: Vec<_> = value.split('.').collect();
        if parts.len() != 3 || parts[0] != "v1" {
            return Err("Invalid protected record");
        }
        let nonce = STANDARD
            .decode(parts[1])
            .map_err(|_| "Invalid protected record")?;
        if nonce.len() != 12 {
            return Err("Invalid protected record");
        }
        let bytes = STANDARD
            .decode(parts[2])
            .map_err(|_| "Invalid protected record")?;
        let cipher =
            Aes256Gcm::new_from_slice(self.key.as_ref()).map_err(|_| "Encryption unavailable")?;
        let plain = Zeroizing::new(
            cipher
                .decrypt(
                    nonce.as_slice().into(),
                    Payload {
                        msg: &bytes,
                        aad: context.as_bytes(),
                    },
                )
                .map_err(|_| "Cannot decrypt record; wrong key or corrupt data")?,
        );
        serde_json::from_slice(&plain).map_err(|_| "Invalid protected payload")
    }
}

pub fn hash_password(password: &str) -> SafeResult<PasswordHash> {
    if password.chars().count() < 6 {
        return Err("password_min_6");
    }
    let mut salt = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut salt);
    let mut digest = Zeroizing::new([0u8; 32]);
    pbkdf2_hmac::<Sha256>(password.as_bytes(), &salt, ITERATIONS, digest.as_mut());
    Ok(PasswordHash {
        salt: STANDARD.encode(salt),
        digest: STANDARD.encode(digest.as_ref()),
    })
}
pub fn verify_password(password: &str, expected: &PasswordHash) -> bool {
    let Ok(salt) = STANDARD.decode(&expected.salt) else {
        return false;
    };
    let Ok(stored) = STANDARD.decode(&expected.digest) else {
        return false;
    };
    let mut digest = Zeroizing::new([0u8; 32]);
    pbkdf2_hmac::<Sha256>(password.as_bytes(), &salt, ITERATIONS, digest.as_mut());
    stored.len() == 32 && bool::from(digest.as_ref().ct_eq(stored.as_slice()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn encryption_authenticates_record_context_and_key() {
        let c = Crypto::new([1; 32]);
        let value = c.seal("vault", &vec!["private"]).unwrap();
        assert!(!value.contains("private"));
        assert_eq!(
            c.open::<Vec<String>>("vault", &value).unwrap(),
            vec!["private"]
        );
        assert!(c.open::<Vec<String>>("message", &value).is_err());
        assert!(
            Crypto::new([2; 32])
                .open::<Vec<String>>("vault", &value)
                .is_err()
        );
    }
    #[test]
    fn password_minimum_only_and_random_salts() {
        assert!(hash_password("12345").is_err());
        let a = hash_password("123456").unwrap();
        let b = hash_password("123456").unwrap();
        assert_ne!(a.salt, b.salt);
        assert!(verify_password("123456", &a));
        assert!(!verify_password("wrong", &a));
    }
}
