$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json

try {
    $excel = [Runtime.InteropServices.Marshal]::GetActiveObject('Excel.Application')
} catch {
    throw 'Cannot connect to an open Microsoft Excel session. Open the workbook in Excel and switch focus back to USB Agent.'
}

$book = $null
foreach ($candidate in $excel.Workbooks) {
    if ($candidate.FullName -ieq $request.file) {
        $book = $candidate
        break
    }
}
if ($null -eq $book) { throw 'The selected workbook is not open in that Excel session.' }

if ($request.operation -eq 'sheets') {
    $names = @($book.Worksheets | ForEach-Object { $_.Name })
    ConvertTo-Json -InputObject @{ sheets = $names } -Compress
    exit
}

$sheet = $book.Worksheets.Item($request.sheet)
$range = $sheet.Range($request.range)
if ($request.operation -eq 'write') {
    if ($range.Cells.CountLarge -ne 1) { throw 'Exactly one cell is required.' }
    if ($book.ReadOnly) { throw 'The workbook is read-only in Excel.' }
    if ($range.HasArray -or $range.MergeCells) { throw 'Array and merged cells must be edited in Excel directly.' }
    $old = $range.Value2
    if ($null -eq $request.value) {
        $null = $range.ClearContents()
    } elseif ($request.value -is [string]) {
        $range.Value2 = "'" + $request.value
    } elseif ($request.value -is [bool]) {
        $range.Value2 = [bool]$request.value
    } else {
        $range.Value2 = [double]$request.value
    }
    ConvertTo-Json -InputObject @{ sheet = $request.sheet; cell = $request.range; previous = $old; value = $range.Value2; saved = $book.Saved } -Compress
    exit
}

$rows = [System.Collections.Generic.List[Object]]::new()
$values = $range.Value2
for ($row = 1; $row -le $range.Rows.Count; $row++) {
    $cells = [System.Collections.Generic.List[Object]]::new()
    for ($column = 1; $column -le $range.Columns.Count; $column++) {
        if ($values -is [array]) {
            $cells.Add($values.GetValue($row, $column))
        } else {
            $cells.Add($values)
        }
    }
    $rows.Add($cells.ToArray())
}
ConvertTo-Json -InputObject @{ sheet = $request.sheet; range = $request.range; rows = $rows.ToArray() } -Compress -Depth 5
