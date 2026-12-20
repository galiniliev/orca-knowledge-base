import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, copyFileSync, writeFileSync, renameSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const native = require('./windows-security.cjs');
if (process.platform !== 'win32' || process.argv.length !== 3) {
  throw new Error('Usage on Windows: node backend/configure-windows.mjs /absolute/path/to/installed/Orca');
}
const requested = resolve(process.argv[2]);
if (!/^[a-z]:\\/i.test(requested)) throw new Error('Use a local Windows Orca installation');
if (realpathSync(requested) !== requested) throw new Error('Orca installation must not be linked');
const script = `$ErrorActionPreference='Stop'; $p=Join-Path $env:ORCA_KNOWLEDGE_SETUP_INSTALLATION 'Orca.exe'; $s=Get-AuthenticodeSignature -LiteralPath $p; $v=(Get-Item -LiteralPath $p).VersionInfo; @{status=[string]$s.Status; subject=$s.SignerCertificate.Subject; thumbprint=$s.SignerCertificate.Thumbprint; product=$v.ProductName} | ConvertTo-Json -Compress`;
const attestation = JSON.parse(execFileSync(join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script], {
  encoding: 'utf8', windowsHide: true,
  env: { ...process.env, PSModulePath: join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/Modules'), ORCA_KNOWLEDGE_SETUP_INSTALLATION: requested },
}));
if (attestation.status !== 'Valid' || attestation.product !== 'Orca' ||
    attestation.subject !== 'CN=SignPath Foundation, O=SignPath Foundation, L=Lewes, S=Delaware, C=US') {
  throw new Error('Expected the trusted, Authenticode-valid SignPath Foundation Orca installation');
}
const manifest = JSON.parse(native.regularFile(join(requested, native.manifestRelative)).toString('utf8'));
if (manifest.name !== '@orca/windows-security' || manifest.private !== true || !manifest.os?.includes('win32')) {
  throw new Error('Installed dependency is not the Orca Windows security package');
}
const receipt = { format: 'orca-knowledge-windows-security-v1', installation: requested, arch: process.arch,
  packageVersion: manifest.version, orcaSha256: native.digest(join(requested, 'Orca.exe')),
  manifestSha256: native.digest(join(requested, native.manifestRelative)),
  nativeSha256: native.digest(join(requested, native.binaryRelative)),
  reviewedAt: new Date().toISOString(), attestation };
// Load only the installation just attested above, never a package resolved through PATH/NODE_PATH.
const raw = require(join(requested, native.binaryRelative));
const security = { userSid: raw.currentUserSid(), addon: {
  getDaclAces: path => raw.getDaclAces(path), setDaclSddl: (path, sddl) => raw.setDaclSddl(path, sddl),
}};
mkdirSync(dirname(native.receiptPath), { recursive: true, mode: 0o700 });
native.protectDirectory(security, dirname(native.receiptPath));
if (existsSync(native.receiptPath)) copyFileSync(native.receiptPath, `${native.receiptPath}.${Date.now()}.bak`);
const temporary = `${native.receiptPath}.${process.pid}.tmp`;
writeFileSync(temporary, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
renameSync(temporary, native.receiptPath);
native.requireWindowsSecurity();
console.log(JSON.stringify({ configured: true, receipt: native.receiptPath, packageVersion: receipt.packageVersion, arch: receipt.arch, signer: attestation.subject }));
