# X1 GHOST — Cria cobranca Pix no Mercado Pago com external_reference do teste real
# Uso: powershell -ExecutionPolicy Bypass -File mp-teste-pagamento.ps1

$ErrorActionPreference = 'Stop'

$refPadrao = 'x1test_edd199787b87c8f6c53bb1bdd64f69341e81'

Write-Host ''
Write-Host '=== X1 GHOST >> Cobranca Pix de teste (R$ 1,00) ===' -ForegroundColor Green
Write-Host ''

Write-Host 'Cole o ACCESS TOKEN (APP_USR-7715948504581067-...) e aperte Enter:' -ForegroundColor Yellow
$token = Read-Host 'Token'
$token = $token.Trim()

if ($token -eq '') {
    Write-Host 'ERRO: token vazio. Rode o script de novo.' -ForegroundColor Red
    exit 1
}

Write-Host ''
Write-Host 'Cole o SEU E-MAIL (da conta Mercado Pago) e aperte Enter:' -ForegroundColor Yellow
$email = Read-Host 'E-mail'
$email = $email.Trim()

Write-Host ''
Write-Host "Codigo de teste (external_reference):" -ForegroundColor Yellow
$ref = Read-Host "Aperte ENTER para usar [$refPadrao] ou cole o codigo atual"
$ref = $ref.Trim()
if ($ref -eq '') { $ref = $refPadrao }

$body = @{
    transaction_amount = 1.00
    payment_method_id  = 'pix'
    description        = 'X1 Ghost - teste webhook'
    external_reference = $ref
    payer              = @{ email = $email }
} | ConvertTo-Json

try {
    $r = Invoke-RestMethod -Uri 'https://api.mercadopago.com/v1/payments' -Method Post `
        -Headers @{ Authorization = "Bearer $token"; 'Content-Type' = 'application/json'; 'X-Idempotency-Key' = [guid]::NewGuid().ToString() } `
        -Body $body

    Write-Host ''
    Write-Host '=== COBRANCA PIX CRIADA ===' -ForegroundColor Green
    Write-Host ''
    Write-Host "  ID do pagamento:   $($r.id)" -ForegroundColor Cyan
    Write-Host "  status:            $($r.status)" -ForegroundColor Cyan
    Write-Host "  external_reference: $($r.external_reference)" -ForegroundColor Cyan

    $pixCode = $r.point_of_interaction.transaction_data.qr_code
    if (-not $pixCode) {
        Write-Host 'AVISO: nao achei o codigo Pix na resposta. Me manda print do que apareceu.' -ForegroundColor Yellow
    } else {
        Write-Host ''
        Write-Host '>>> PIX COPIA E COLA (pague R$ 1,00 pelo app do seu banco):' -ForegroundColor Magenta
        Write-Host $pixCode
        Write-Host ''
        Write-Host 'Copie o codigo acima (selecione + Enter), abra o app do seu banco,' -ForegroundColor Yellow
        Write-Host 'escolha Pix Copia e Cola, cole e pague R$ 1,00.' -ForegroundColor Yellow
        Write-Host ''
        Write-Host 'Verificando o status a cada 10 segundos (maximo 3 minutos)...' -ForegroundColor Yellow
        Write-Host 'IMPORTANTE: o X1 Ghost valida o webhook AUTOMATICAMENTE quando o Pix cair.' -ForegroundColor Yellow
        $pgId = $r.id
        for ($i = 1; $i -le 18; $i++) {
            Start-Sleep -Seconds 10
            try {
                $p = Invoke-RestMethod -Uri "https://api.mercadopago.com/v1/payments/$pgId" -Method Get `
                    -Headers @{ Authorization = "Bearer $token" }
                Write-Host "  [$i] status: $($p.status)" -ForegroundColor Gray
                if ($p.status -eq 'approved') {
                    Write-Host ''
                    Write-Host '=== PAGAMENTO APROVADO! ===' -ForegroundColor Green
                    Write-Host 'Veja no painel do X1 Ghost: deve mostrar "Evento real validado. Entrega automatica ativada."' -ForegroundColor Green
                    break
                }
            } catch {
                Write-Host "  [$i] falha ao consultar (segue tentando)..." -ForegroundColor Gray
            }
        }
    }
} catch {
    Write-Host ''
    Write-Host '=== ERRO NA CHAMADA ===' -ForegroundColor Red
    if ($_.Exception.Response) {
        $stream = $_.Exception.Response.GetResponseStream()
        $reader = New-Object System.IO.StreamReader($stream)
        Write-Host "Resposta do MP: $($reader.ReadToEnd())" -ForegroundColor Red
    } else {
        Write-Host $_.Exception.Message -ForegroundColor Red
    }
    Write-Host 'Me mande um print dessa mensagem no chat do OpenCode.' -ForegroundColor Yellow
}

Write-Host ''
Read-Host 'Aperte ENTER para fechar'
