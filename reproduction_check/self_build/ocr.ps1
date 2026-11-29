param(
    [Parameter(Mandatory=$true)][string]$PdfPath,
    [int]$First=1,
    [int]$Last=440
)
$ErrorActionPreference='Stop'
$source=(Resolve-Path -LiteralPath $PdfPath).Path
$hash=(Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant()
$root=Join-Path $PSScriptRoot "../private/network-$hash"
$images=Join-Path $root 'images'
$pages=Join-Path $root 'pages'
New-Item -ItemType Directory -Force $images,$pages | Out-Null
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null=[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null=[Windows.Storage.Streams.IRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
$null=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Globalization.Language,Windows.Globalization,ContentType=WindowsRuntime]
$op=[System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1' } | Select-Object -First 1
function Await-Result($operation,$type) {
    $task=$op.MakeGenericMethod($type).Invoke($null,@($operation))
    $task.Wait()
    $task.Result
}
$engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('zh-Hans'))
if(-not $engine){throw 'Windows Chinese Simplified OCR unavailable'}
for($page=$First;$page -le $Last;$page++){
    $json=Join-Path $pages ("{0:D3}.json" -f $page)
    if(Test-Path -LiteralPath $json){
        if((Get-Content -Raw -Encoding utf8 -LiteralPath $json | ConvertFrom-Json).status -ne 'error'){continue}
    }
    $image=Join-Path $images ("{0:D3}.png" -f $page)
    $stream=$null
    $bitmap=$null
    try{
        if(-not (Test-Path -LiteralPath $image)){
            & pdftoppm -f $page -l $page -scale-to 2100 -singlefile -png $source ($image.Substring(0,$image.Length-4))
            if($LASTEXITCODE -ne 0){throw 'Rendering failed'}
        }
        $file=Await-Result ([Windows.Storage.StorageFile]::GetFileFromPathAsync([IO.Path]::GetFullPath($image))) ([Windows.Storage.StorageFile])
        $stream=Await-Result ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
        $decoder=Await-Result ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
        $bitmap=Await-Result ($decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,[Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore)) ([Windows.Graphics.Imaging.SoftwareBitmap])
        $result=Await-Result ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
        $lines=@(foreach($line in $result.Lines){
            $words=@($line.Words)
            [ordered]@{
                text=$line.Text -replace '(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])',''
                y=($words | ForEach-Object {$_.BoundingRect.Y} | Measure-Object -Minimum).Minimum
            }
        })
        $record=[ordered]@{pdfPage=$page;status=if($lines.Count){'ocr'}else{'needs-review'};height=$bitmap.PixelHeight;lines=$lines}
    } catch {
        $record=[ordered]@{pdfPage=$page;status='error';error=$_.Exception.ToString()}
    } finally {
        if($bitmap){$bitmap.Dispose()}
        if($stream){$stream.Dispose()}
    }
    [IO.File]::WriteAllText("$json.tmp",($record | ConvertTo-Json -Depth 5),[Text.UTF8Encoding]::new($false))
    Move-Item -LiteralPath "$json.tmp" -Destination $json -Force
    Write-Output "$page $($record.status)"
}
