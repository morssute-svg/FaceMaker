# The launcher's only input is a literal local filename, never a command.
param([switch] $Headless)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetDirectoryName($PSScriptRoot)
$title = 'Face Maker · 离线可编辑工程'
$reason = '请检查项目文件是否完整，磁盘是否有足够可用空间。'
$window = $null
$sourceStream = $null
$runtimeLock = $null
$scriptLock = $null
$expressionLock = $null
$child = $null
$started = $false
$timer = [Diagnostics.Stopwatch]::StartNew()

function Test-LocalPath([string] $File) {
    if ($File -notmatch '^[a-z]:[\\/]' -or $File.Substring(2).Contains(':')) { return $false }
    if ($File -match '[\x00-\x1f"<>|?*]' -or $File -match '(^|[\\/])(CON|AUX|NUL|PRN|COM[0-9]|LPT[0-9])([ .]|$)') { return $false }
    $path = [IO.Path]::GetFullPath($File)
    $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($path))
    if ($drive.DriveType -notin @('Fixed','Removable')) { return $false }
    $current = $drive.Name
    foreach ($piece in $path.Substring(3).Split('\')) {
        if (!$piece) { continue }
        $current = [IO.Path]::Combine($current,$piece)
        if ([IO.File]::GetAttributes($current) -band [IO.FileAttributes]::ReparsePoint) { return $false }
    }
    return $true
}
function New-LocalDirectory([string] $Parent,[string] $Leaf) {
    $path = [IO.Path]::Combine($Parent,$Leaf)
    [void][IO.Directory]::CreateDirectory($path)
    if (!(Test-LocalPath $path)) { throw 'Location' }
    return $path
}

try {
    if (!$Headless) {
        Add-Type -AssemblyName System.Windows.Forms
        [Windows.Forms.Application]::EnableVisualStyles()
    }
    $source = $env:FM_EXPR_INPUT
    $reason = '一次请选取一个工作台导出的 .fmexpr 文件。'
    if ($env:FM_EXPR_EXTRA) { throw 'Multiple' }
    if (!$source -and !$Headless) {
        $dialog = [Windows.Forms.OpenFileDialog]::new()
        $dialog.Title = '选取从捏脸工作台下载的可编辑工程数据'
        $dialog.Filter = 'Face Maker 可编辑工程数据 (*.fmexpr)|*.fmexpr'
        $dialog.AddExtension = $false
        $dialog.DereferenceLinks = $false
        $dialog.RestoreDirectory = $true
        if ($dialog.ShowDialog() -ne 'OK') { exit 0 }
        $source = $dialog.FileName
        $dialog.Dispose()
    }
    $reason = '请选择本地磁盘上的 .fmexpr 文件，不支持快捷方式或网络位置。'
    if ([IO.Path]::GetExtension($source) -ine '.fmexpr' -or !(Test-LocalPath $source)) { throw 'Input' }
    $sourceStream = [IO.File]::Open($source,'Open','Read','Read')
    $reason = '数据不完整、版本不符或超出大小限制。请从工作台重新导出。'
    if ($sourceStream.Length -lt 14688176 -or $sourceStream.Length -gt 160MB) { throw 'Size' }
    $magic = [byte[]]::new(8)
    if ($sourceStream.Read($magic,0,8) -ne 8 -or [Text.Encoding]::ASCII.GetString($magic) -cne 'FMEXPR01') { throw 'Format' }
    $sourceStream.Position = 0

    $reason = '便携版 Blender 或可编辑工程脚本与已核验版本不符，请检查项目完整性。'
    $exe = Join-Path $root '.runtime\blender-4.5.18-windows-x64\blender.exe'
    $scriptFile = Join-Path $PSScriptRoot 'cycles.py'
    $entry = Join-Path $PSScriptRoot 'expression.py'
    if (!(Test-LocalPath $entry) -or !(Test-LocalPath $exe) -or !(Test-LocalPath $scriptFile)) { throw 'Runtime' }
    # Keep the reviewed bytes read-locked until Blender exits.
    $runtimeLock = [IO.File]::Open($exe,'Open','Read','Read')
    $scriptLock = [IO.File]::Open($scriptFile,'Open','Read','Read')
    $expressionLock = [IO.File]::Open($entry,'Open','Read','Read')
    $expressionHash = 'F8D490E01392216EBC3D7EAD56780F248325FE45F20A73CE93D6D2E985B094D7'
    if ((Get-FileHash -InputStream $expressionLock -Algorithm SHA256).Hash -ne $expressionHash) { throw 'Entry' }
    if ((Get-FileHash -InputStream $runtimeLock -Algorithm SHA256).Hash -ne '8959B9801E03F57181DF777B851119C82259820BC765E43754BFFB0468B4254F') { throw 'Runtime' }
    $scriptHash = 'D6C565EA7168C688B4D81CA1AE0F5E387E75E77A2CAE71A7F3CA91061C26EADF'
    if ((Get-FileHash -InputStream $scriptLock -Algorithm SHA256).Hash -ne $scriptHash) { throw 'Script' }

    $reason = '无法创建独立输出目录，请检查项目位置、磁盘空间和写入权限。'
    $id = [Guid]::NewGuid().ToString('N')
    if ($Headless) {
        $work = New-LocalDirectory $root 'work'
        $job = New-LocalDirectory $work ('run-' + $id)
        $destination = $job
    } else {
        $work = New-LocalDirectory $root 'work'
        $job = New-LocalDirectory $work ('expressions-' + $id)
        $destination = New-LocalDirectory $root '表情工程成品'
    }
    $stage = New-LocalDirectory $job 'stage'
    $cache = New-LocalDirectory $job 'private'
    $config = [Diagnostics.ProcessStartInfo]::new()
    $config.FileName = $exe
    $config.WorkingDirectory = $cache
    $config.UseShellExecute = $false
    $config.CreateNoWindow = $true
    $config.RedirectStandardInput = $true
    $config.RedirectStandardOutput = $true
    $config.RedirectStandardError = $true
    $config.Arguments = '--background --factory-startup --disable-autoexec --offline-mode --python-exit-code 17 --python "' + $entry + '"'
    $vars = $config.EnvironmentVariables
    $vars.Clear()
    foreach ($key in @('SystemRoot','WINDIR','SystemDrive','ProgramData','ProgramFiles','ProgramFiles(x86)','ProgramW6432','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE')) {
        $vars[$key] = [Environment]::GetEnvironmentVariable($key)
    }
    $vars['PATH'] = "$env:SystemRoot\System32;$env:SystemRoot"
    foreach ($key in @('USERPROFILE','HOME','APPDATA','LOCALAPPDATA','TEMP','TMP','BLENDER_USER_RESOURCES')) { $vars[$key] = $cache }
    foreach ($leaf in @('config','scripts','extensions','cache','datafiles')) {
        $vars['BLENDER_USER_' + $leaf.ToUpperInvariant()] = New-LocalDirectory $cache $leaf
    }
    $vars['CUDA_CACHE_PATH'] = $cache
    $vars['OPTIX_CACHE_PATH'] = $cache
    $vars['FM_STAGE'] = $stage

    if (!$Headless) {
        $window = [Windows.Forms.Form]::new()
        $window.Text = $title
        $window.StartPosition = 'CenterScreen'
        $window.FormBorderStyle = 'FixedDialog'
        $window.ControlBox = $false
        $window.ClientSize = [Drawing.Size]::new(420,106)
        $status = [Windows.Forms.Label]::new()
        $status.SetBounds(18,14,390,48)
        $bar = [Windows.Forms.ProgressBar]::new()
        $bar.SetBounds(18,70,380,12)
        $bar.Style = 'Marquee'
        $window.Controls.AddRange(@($status,$bar))
        $status.Text = '正在检查作品，随后自动生成工程与预览图。'
        $window.Show()
        [Windows.Forms.Application]::DoEvents()
    }
    $reason = '可编辑工程没有完成，请检查数据完整性、磁盘空间与可用内存。原作保持不变。'
    $child = [Diagnostics.Process]::new()
    $child.StartInfo = $config
    $started = $child.Start()
    $stdout = $child.StandardOutput.ReadToEndAsync()
    $stderr = $child.StandardError.ReadToEndAsync()
    $transfer = $sourceStream.CopyToAsync($child.StandardInput.BaseStream)
    $closed = $false
    while (!$child.WaitForExit(200)) {
        if (!$closed -and $transfer.IsCompleted) {
            [void]$transfer.GetAwaiter().GetResult()
            $child.StandardInput.Close()
            $closed = $true
        }
        if ($timer.Elapsed.TotalMinutes -gt 45) {
            $reason = '本次可编辑工程超过 45 分钟，已停止，原作保持不变。'
            $child.Kill()
            throw 'Timeout'
        }
        if ($window) {
            $status.Text = "正在后台生成可编辑工程 · 已用 $([int]$timer.Elapsed.TotalSeconds) 秒" + [Environment]::NewLine + '首次运行或使用 CPU 可能需要几分钟，请稍候。'
            [Windows.Forms.Application]::DoEvents()
        }
    }
    if ($stdout.Result.Contains('FM_REJECT')) { $reason = '数据损坏或模型与工作台不匹配，请重新导出 .fmexpr。' }
    if ($Headless) {
        $stdout.Result.Split([char]10) | Where-Object { $_ -match '^FM_[A-Z]+( [0-9a-zA-Z_.-]+)*\s*$' }
    }
    if ($child.ExitCode -ne 0 -or !$stdout.Result.Contains('FM_READY')) { throw 'Cycles' }
    foreach ($leaf in @('Expressions.blend','Current.png')) {
        $product = [IO.FileInfo]::new([IO.Path]::Combine($stage,$leaf))
        if (!$product.Exists -or !(Test-LocalPath $product.FullName) -or $product.Length -lt 1024) { throw 'Output' }
    }
    $name = (Get-Date -Format 'yyyy-MM-dd_HHmmss') + '-' + $id.Substring(0,8)
    $folder = [IO.Path]::Combine($destination,$name)
    [IO.Directory]::Move($stage,$folder)
    $duration = [Math]::Round($timer.Elapsed.TotalSeconds,1)
    if ($Headless) {
        Write-Output ("FM_RESULT run-{0}/{1} {2}s" -f $id,$name,$duration)
    } else {
        $window.Close()
        [void][Windows.Forms.MessageBox]::Show("可编辑工程已生成，用时 $duration 秒。请在项目的「表情工程成品」目录查看 " + $name + "。"+[Environment]::NewLine+"Current.png 是成品图，Expressions.blend 可继续编辑。",$title,'OK','Information')
    }
} catch {
    if ($window) { $window.Close() }
    if ($Headless) { Write-Output "FM_STOP $reason" }
    else { [void][Windows.Forms.MessageBox]::Show($reason,$title,'OK','Warning') }
    exit 1
} finally {
    if ($sourceStream) { $sourceStream.Dispose() }
    if ($child) {
        if ($started -and !$child.HasExited) { $child.Kill() }
        $child.Dispose()
    }
    if ($expressionLock) { $expressionLock.Dispose() }
    if ($scriptLock) { $scriptLock.Dispose() }
    if ($runtimeLock) { $runtimeLock.Dispose() }
    if ($window) { $window.Dispose() }
}
