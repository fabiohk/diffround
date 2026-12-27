$root = "$PWD"; $exe = (Get-Process -Id $PID).Path
"PowerShell $($PSVersionTable.PSVersion)"
foreach ($doc in "README.md", "README.pt-BR.md") {
  $text = [IO.File]::ReadAllText("$root\$doc")
  $block = [regex]::Match($text, '(?s)\*\*Windows \(.*?```powershell\r?\n(.*?)```').Groups[1].Value
  foreach ($case in "ok", "download", "hash", "extract") {
    $dir = "$env:RUNNER_TEMP\" + [guid]::NewGuid(); mkdir $dir | Out-Null; Set-Location $dir
    $shim = @{ ok = ''
      download = '$url = "$url/missing"'
      hash = '$real = (Get-Command curl.exe -CommandType Application)[0].Source; function curl.exe { & $real -fL -O "$url/$name.tar.gz" -O "$url/$name.tar.gz.sha256"; Add-Content "$name.tar.gz" corrupt }'
      extract = 'Set-Alias tar fail; function fail { [CmdletBinding()]param([Parameter(ValueFromRemainingArguments)]$rest) $PSCmdlet.WriteError([Management.Automation.ErrorRecord]::new([Exception]::new("tar"), "x", 0, $null)) }' }[$case]
    $code = $block
    if ($case -eq "download") { $code = $block.Replace("download/v0.9.0", "download/v0.0.0"); $shim = '' }
    $end = 'if ($env:Path -eq $before) { "PATH same" } else { "PATH changed: " + (Get-Command diffround).Source; $env:DIFFROUND_LANG = "pt-BR"; diffround inbox now --demo | Select-Object -First 1 }'
    [IO.File]::WriteAllText("$dir\run.ps1", "$shim`n`$before = `$env:Path`n$code`n$end`n", [Text.UTF8Encoding]::new($true))
    $out = (cmd /c "`"$exe`" -NoProfile -ExecutionPolicy Bypass -File run.ps1 2>&1" | Out-String)
    "== $doc $case"; ($out -split "`r?`n" | Where-Object { $_ -match "PATH|diffround 0|SHA|#83|error" }) -join "`n"
    if ($case -eq "ok") { $good = $out.Contains("PATH changed: $dir") } else { $good = $out.Contains("PATH same") -and -not ($out -match "(?m)^diffround 0") }
    if (-not $good) { $out; throw "$doc $case failed" }
  }
}
exit 0
