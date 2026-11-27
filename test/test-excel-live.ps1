param([Parameter(Mandatory=$true)][string] $Node)
$ErrorActionPreference = 'Stop'
if (Get-Process -Name EXCEL -ErrorAction SilentlyContinue) {
    throw 'Close Excel before this test. It opens and closes an isolated fixture workbook.'
}
$file = Join-Path ([System.IO.Path]::GetTempPath()) ('usbagent-fixture-' + [Guid]::NewGuid() + '.xlsx')
$fixtureTest = Join-Path $PSScriptRoot 'excel-live.fixture.mjs'
$app = $null
$book = $null
try {
    $app = New-Object -ComObject Excel.Application
    $app.DisplayAlerts = $false
    $book = $app.Workbooks.Add(-4167)
    $sheet = $book.Worksheets.Item(1)
    $sheet.Name = 'Input'
    $sheet.Range('A1').Value2 = [double]41
    $sheet.Range('B1').Formula = '=A1+1'
    $book.SaveAs($file, 51)
    $book.Close($false)
    $book = $null
    $env:USBAgentExcelFixture = $file
    & $Node $fixtureTest disk
    if ($LASTEXITCODE -ne 0) { throw 'Native Excel file round-trip failed.' }
    $book = $app.Workbooks.Open($file)
    if ($book.Worksheets.Item(1).Range('B1').Value2 -ne 51) { throw 'Excel did not recalculate the edited file.' }
    $app.Visible = $true
    $app.WindowState = -4140
    Start-Sleep -Seconds 2
    & $Node $fixtureTest live
    if ($LASTEXITCODE -ne 0) { throw 'Live Excel integration failed.' }
    Write-Output 'PASS: real Excel created, reopened, recalculated and edited the fixture workbook.'
} finally {
    if ($book) { $book.Close($false) }
    if ($app) { $app.Quit() }
    if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
}
