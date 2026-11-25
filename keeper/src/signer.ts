// Where the keeper's and the trader's accounts come from. A key is never printed and never stored in this repo: it is
// either decrypted from a Foundry keystore with a password typed at startup, or read from PRIVATE_KEY (for the
// trader, TRADER_KEYSTORE and TRADER_PRIVATE_KEY).
import { createDecipheriv, pbkdf2Sync, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { hexToBytes, keccak256, bytesToHex, type Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

export function keystorePath(name: string): string {
  return existsSync(name) ? name : join(homedir(), ".foundry", "keystores", name);
}

export function loadSigner(): Promise<PrivateKeyAccount> {
  return signerFrom("KEYSTORE", "PRIVATE_KEY", "the keeper needs KEYSTORE=<foundry keystore name> (or PRIVATE_KEY); pass --no-keeper to only index");
}

/** The trader's own account (--trade), kept apart from the keeper's so their nonces never collide. */
export function loadTraderSigner(): Promise<PrivateKeyAccount> {
  return signerFrom("TRADER_KEYSTORE", "TRADER_PRIVATE_KEY", "--trade needs TRADER_KEYSTORE=<foundry keystore name> (or TRADER_PRIVATE_KEY)");
}

async function signerFrom(keystoreVar: string, keyVar: string, missing: string): Promise<PrivateKeyAccount> {
  const name = process.env[keystoreVar];
  if (name) {
    const password = await promptHidden(`Password for keystore ${name}: `);
    return privateKeyToAccount(decryptKeystore(readFileSync(keystorePath(name), "utf8"), password));
  }
  const key = process.env[keyVar];
  if (key) return privateKeyToAccount(key as Hex);
  throw new Error(missing);
}

/** Decrypts a version 3 keystore (scrypt or pbkdf2, AES-128-CTR), the format `cast wallet import` writes. */
export function decryptKeystore(json: string, password: string): Hex {
  const { crypto } = JSON.parse(json);
  const kp = crypto.kdfparams;
  const salt = Buffer.from(kp.salt, "hex");
  const derived: Buffer =
    crypto.kdf === "scrypt"
      ? scryptSync(password, salt, kp.dklen, { N: kp.n, r: kp.r, p: kp.p, maxmem: 256 * kp.n * kp.r })
      : pbkdf2Sync(password, salt, kp.c, kp.dklen, "sha256");
  const ciphertext = Buffer.from(crypto.ciphertext, "hex");
  const mac = hexToBytes(keccak256(bytesToHex(Buffer.concat([derived.subarray(16, 32), ciphertext]))));
  const expected = Buffer.from(crypto.mac, "hex");
  if (mac.length !== expected.length || !timingSafeEqual(mac, expected)) throw new Error("wrong keystore password");
  const decipher = createDecipheriv("aes-128-ctr", derived.subarray(0, 16), Buffer.from(crypto.cipherparams.iv, "hex"));
  return `0x${Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("hex")}`;
}

/** Reads a line from the terminal without echoing it. */
function promptHidden(prompt: string): Promise<string> {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) return Promise.reject(new Error("a keystore password needs an interactive terminal"));
  return new Promise((resolve, reject) => {
    stdout.write(prompt);
    let input = "";
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          stdout.write("\n");
          return resolve(input);
        }
        if (ch === "\u0003") {
          stdin.setRawMode(false);
          return reject(new Error("cancelled"));
        }
        input = ch === "\u007f" ? input.slice(0, -1) : input + ch;
      }
    };
    stdin.on("data", onData);
  });
}
