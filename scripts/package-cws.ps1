<#
.SYNOPSIS
  Creates a clean Chrome Web Store submission ZIP with forward-slash entry paths,
  excluding dev, test, and doc files.
#>
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$Root = Split-Path -Parent $PSScriptRoot
$Manifest = Get-Content (Join-Path $Root 'manifest.json') -Raw | ConvertFrom-Json
$Version = $Manifest.version
$OutDir = Join-Path $Root 'dist'
$ZipPath = Join-Path $OutDir "socialdeck-v$Version.zip"

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }

$IncludeDirs = @('background', 'dashboard', 'icons', 'popup', 'rules', 'shared', 'sidepanel')
$FilesToPack = [System.Collections.Generic.List[System.IO.FileInfo]]::new()
$FilesToPack.Add((Get-Item (Join-Path $Root 'manifest.json')))

foreach ($dirName in $IncludeDirs) {
  $dirPath = Join-Path $Root $dirName
  foreach ($file in (Get-ChildItem -Path $dirPath -Recurse -File)) {
    $FilesToPack.Add($file)
  }
}

$zip = [System.IO.Compression.ZipFile]::Open($ZipPath, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  foreach ($file in $FilesToPack) {
    $rel = $file.FullName.Substring($Root.Length).TrimStart('\', '/').Replace('\', '/')
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
      $zip,
      $file.FullName,
      $rel,
      [System.IO.Compression.CompressionLevel]::Optimal
    ) | Out-Null
  }
} finally {
  $zip.Dispose()
}

Write-Host "Packaged clean CWS archive: $ZipPath"
$verify = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
try {
  Write-Host "Archive entries ($($verify.Entries.Count)):"
  $verify.Entries | ForEach-Object { Write-Host "  $($_.FullName)" }
} finally {
  $verify.Dispose()
}
