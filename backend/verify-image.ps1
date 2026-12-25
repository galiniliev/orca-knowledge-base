$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
Add-Type -TypeDefinition 'using Microsoft.Win32.SafeHandles;
using System.Runtime.InteropServices;
public static class KnowledgePath {
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern SafeFileHandle CreateFile(string path, uint access, uint share,
    System.IntPtr security, uint disposition, uint flags, System.IntPtr template);
}'
$path = $env:KNOWLEDGE_IMAGE
$locks = New-Object System.Collections.Stack
try {
  $current = [IO.Path]::GetPathRoot($path)
  foreach ($part in $path.Substring($current.Length).Split('\')) {
    $current = [IO.Path]::Combine($current, $part)
    # GENERIC_READ, FILE_SHARE_READ, OPEN_EXISTING, BACKUP_SEMANTICS | OPEN_REPARSE_POINT
    $handle = [KnowledgePath]::CreateFile($current,2147483648,1,[IntPtr]::Zero,3,0x2200000,[IntPtr]::Zero)
    if ($handle.IsInvalid) { throw "Cannot stabilize native path: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())" }
    $locks.Push($handle)
    if ([IO.File]::GetAttributes($current) -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked native path' }
  }
  $sig = Get-AuthenticodeSignature -LiteralPath $path
  if ($sig.Status -ne 'Valid' -or $sig.SignatureType -ne 'Authenticode' -or
      $sig.SignerCertificate.Subject -cne 'CN=SignPath Foundation, O=SignPath Foundation, L=Lewes, S=Delaware, C=US') { throw 'Untrusted embedded signature' }
  # One embedded PKCS#7 entry, one signer, no nested signatures. Windows checks
  # the image digest; SignedCms exposes that same signature's signed attributes.
  $bytes = [IO.File]::ReadAllBytes($path)
  $pe = [BitConverter]::ToUInt32($bytes,60)
  if ([BitConverter]::ToUInt16($bytes,$pe+24) -ne 0x20b) { throw 'Expected PE32+' }
  $offset = [BitConverter]::ToUInt32($bytes,$pe+168)
  $size = [BitConverter]::ToUInt32($bytes,$pe+172)
  if ($offset + $size -ne $bytes.Length -or $size -lt 9 -or
      [BitConverter]::ToUInt32($bytes,$offset) -ne $size -or
      [BitConverter]::ToUInt32($bytes,$offset+4) -ne 0x20200) { throw 'Unexpected certificate table' }
  $cms = New-Object Security.Cryptography.Pkcs.SignedCms
  $cms.Decode([byte[]]$bytes[($offset+8)..($bytes.Length-1)])
  $cms.CheckSignature($true)
  $signer = $cms.SignerInfos[0]
  if ($cms.SignerInfos.Count -ne 1 -or $signer.Certificate.Thumbprint -ne $sig.SignerCertificate.Thumbprint -or
      @($signer.UnsignedAttributes | Where-Object { $_.Oid.Value -eq '1.3.6.1.4.1.311.2.4.1' }).Count) { throw 'Ambiguous signer' }
  $identity = @($signer.SignedAttributes | Where-Object { $_.Oid.Value -eq '1.3.6.1.4.1.311.2.1.12' })
  if ($identity.Count -ne 1 -or $identity[0].Values.Count -ne 1) { throw 'Missing signed identity' }
  # Exact DER SpcSpOpusInfo: BMP program name and IA5 project URL.
  $expected = [byte[]](0x30,0x81,0xa0,0xa0,0x76,0x80,0x74) +
    [Text.Encoding]::BigEndianUnicode.GetBytes('orca_windows_security.node by github.com/stablyai/orca.git') +
    [byte[]](0xa1,0x26,0x80,0x24) + [Text.Encoding]::ASCII.GetBytes('https://github.com/stablyai/orca.git')
  if ([Convert]::ToBase64String($identity[0].Values[0].RawData) -cne [Convert]::ToBase64String($expected)) { throw 'Wrong signed module or project' }
  [Console]::Out.WriteLine('verified')
  [void][Console]::In.ReadLine()
} finally {
  while ($locks.Count) { $locks.Pop().Dispose() }
}
