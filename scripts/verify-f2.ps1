$ErrorActionPreference = 'Stop'
$pi = 'D:\pi-hunnu-2026\packages\coding-agent\dist\cli.js'
$acc = 'D:\PI Agent\work\acceptance'
$root = Join-Path $env:TEMP ('pi-f2-accept-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Force -Path $root | Out-Null
Set-Location $root
$env:HTTPS_PROXY = 'http://127.0.0.1:7890'; $env:HTTP_PROXY = 'http://127.0.0.1:7890'; $env:NODE_USE_ENV_PROXY = '1'
$script:fail = 0
function Result($name, $ok, $extra) { if ($ok) { Write-Host ('PASS  ' + $name + '   ' + $extra) -ForegroundColor Green } else { Write-Host ('FAIL  ' + $name + '   ' + $extra) -ForegroundColor Red; $script:fail++ } }
Write-Host '=== 用例1 正常：edit 后 /undo 与修改前逐字节一致 ===' -ForegroundColor Cyan
[IO.File]::WriteAllText("$root\f2-demo.txt", "ALPHA line one`nsecond line stays`n", (New-Object System.Text.UTF8Encoding($false)))
$before = (Get-FileHash .\f2-demo.txt).Hash
$q1 = '请用 edit 工具把当前目录 f2-demo.txt 里的 ALPHA 改成 BETA，其他内容不要动。'
node $pi -p $q1 | Out-Null
$afterEdit = (Get-FileHash .\f2-demo.txt).Hash
$sid = (Get-ChildItem .\.pi\checkpoints -Directory | Select-Object -First 1).Name
node "$acc\undo-helper.mjs" $root $sid
$afterUndo = (Get-FileHash .\f2-demo.txt).Hash
Result '模型 edit 生效' ($afterEdit -ne $before) ''
Result 'undo 后与修改前逐字节一致' ($afterUndo -eq $before) ''
Result '检查点已弹出' (@(Get-ChildItem .\.pi\checkpoints -Recurse -Directory | Where-Object { $_.Name -match '^\d+$' }).Count -eq 0) ''
Write-Host ''
Write-Host '=== 用例2 边界：连续回滚 / 新建文件 / 二进制 / 目录删除 / 会话隔离 ===' -ForegroundColor Cyan
node "$acc\boundary.mjs" $root
if ($LASTEXITCODE -ne 0) { $script:fail++ }
Write-Host ''
Write-Host '=== 用例3 回归：不触发 /undo 时 write 行为不变 ===' -ForegroundColor Cyan
$q2 = '请用 write 工具在当前目录新建 regress.txt，内容只写 hello-regression 这一行，不要做别的事。'
node $pi -p $q2 | Out-Null
$ok3 = ((Get-Content .\regress.txt -Raw).Trim() -eq 'hello-regression')
Result 'write 新建文件内容正确' $ok3 (Get-Content .\regress.txt -Raw).Trim()
Write-Host ''
if ($script:fail -eq 0) { Write-Host ('全部用例通过；工作目录: ' + $root) -ForegroundColor Green } else { Write-Host ('有 ' + $script:fail + ' 项未通过；工作目录: ' + $root) -ForegroundColor Red }
exit $script:fail