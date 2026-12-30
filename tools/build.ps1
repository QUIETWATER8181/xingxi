param(
  [string]$Out = 'dist\index.html'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
$esbuild = Join-Path $root 'node_modules\@esbuild\win32-x64\esbuild.exe'
if (-not (Test-Path -LiteralPath $esbuild)) { throw "esbuild not found: $esbuild" }
$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Force -Path $dist | Out-Null
$tmpJs = Join-Path $dist '_bundle.js'
$tmpCss = Join-Path $dist '_style.css'

& $esbuild (Join-Path $root 'src\main.js') --bundle --format=iife --platform=browser --target=es2020 --minify --legal-comments=none --charset=utf8 --log-level=warning "--outfile=$tmpJs"
if ($LASTEXITCODE -ne 0) { throw "esbuild JS bundle failed: $LASTEXITCODE" }
& $esbuild (Join-Path $root 'src\style.css') --minify --charset=utf8 --log-level=warning "--outfile=$tmpCss"
if ($LASTEXITCODE -ne 0) { throw "esbuild CSS bundle failed: $LASTEXITCODE" }

$js = [System.IO.File]::ReadAllText($tmpJs, [System.Text.Encoding]::UTF8)
$css = [System.IO.File]::ReadAllText($tmpCss, [System.Text.Encoding]::UTF8)
$template = [System.IO.File]::ReadAllText((Join-Path $root 'src\index.template.html'), [System.Text.Encoding]::UTF8)
$js = $js.Replace('</script', '<\/script')

$audioPath = Join-Path $root 'public\ambient.m4a'
if (Test-Path -LiteralPath $audioPath) {
  $audioB64 = [Convert]::ToBase64String([System.IO.File]::ReadAllBytes($audioPath))
  $ambient = 'window.__NOCTILUCA_AMBIENT__ = "data:audio/mp4;base64,' + $audioB64 + '";'
  Write-Host ("ambient audio embedded: {0:N2} MB" -f ((Get-Item -LiteralPath $audioPath).Length / 1MB))
} else {
  $ambient = 'window.__NOCTILUCA_AMBIENT__ = "";'
  Write-Warning 'public\ambient.m4a not found; audio will be missing'
}

$assetJson = @{}
foreach ($key in 'landmarks','terrain') {
  $assetPath = Join-Path $root "blender\assets\noctiluca_$key.glb"
  if (Test-Path -LiteralPath $assetPath) {
    $assetJson[$key] = [Convert]::ToBase64String([System.IO.File]::ReadAllBytes($assetPath))
    Write-Host ("GLB {0} embedded: {1:N2} MB" -f $key, ((Get-Item -LiteralPath $assetPath).Length / 1MB))
  } else {
    $assetJson[$key] = ''
    Write-Warning "$assetPath not found; $key GLB will be missing"
  }
}
$assets = 'window.__NOCTILUCA_ASSETS__ = ' + ($assetJson | ConvertTo-Json -Compress) + ';'

$html = $template.Replace('/*__STYLE__*/', $css).Replace('/*__ASSETS__*/', $assets).Replace('/*__AMBIENT__*/', $ambient).Replace('/*__SCRIPT__*/', $js)
$outPath = if ([System.IO.Path]::IsPathRooted($Out)) { $Out } else { Join-Path $root $Out }
$outDir = Split-Path -Parent $outPath
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
[System.IO.File]::WriteAllText($outPath, $html, [System.Text.UTF8Encoding]::new($false))
Remove-Item -LiteralPath $tmpJs, $tmpCss -Force -ErrorAction SilentlyContinue
$info = Get-Item -LiteralPath $outPath
Write-Host "built $outPath"
Write-Host ("size: {0:N2} MB | js: {1:N0} KB | css: {2:N0} KB" -f ($info.Length / 1MB), ($js.Length / 1KB), ($css.Length / 1KB))
