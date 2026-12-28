export function invoice(i) {
  const id = 'NS-'+String(10400+i);
  const qty = 12+i%7;
  const money = n => '$'+n.toLocaleString('en-US',{minimumFractionDigits:2});
  const total = money(1960+qty*80);
  const rows = [
    ['01','Visual identity','1','$1,200.00','$1,200.00'],
    ['02','Editorial design',qty,'$80.00',money(qty*80)],
    ['03','Print production','4','$130.00','$520.00'],
    ['04','File preparation','3','$80.00','$240.00']
  ];
  return {id,total,html:`<!doctype html><html><head><title>Invoice ${id}</title>
<style>
* { box-sizing:border-box }
body {margin:0; color:#132927; font:15px Arial,sans-serif; line-height:1.4;}
table {width:100%; border-collapse:collapse; table-layout:fixed;}
td {padding:0;vertical-align:top;}
.right {text-align:right;}
.brand {font-size:26px;font-weight:bold;letter-spacing:-1px;}
.code {font:14px Courier,monospace;text-align:right;padding-top:9px;}
h1 {font-size:82px;letter-spacing:-4px;line-height:1.1;margin:54px 0 34px;}
.label {font-size:11px;font-weight:bold;letter-spacing:1.4px;color:#47635e;margin-bottom:9px;}
.details td {border-top:2px solid #132927;padding:17px 0 38px;}
.items td {padding:16px 0;border-bottom:1px solid #c9d2ce;text-align:right;}
.items td:first-child {width:8%;text-align:left;color:#47635e;}
.items td:nth-child(2) {width:40%;text-align:left;font-weight:bold;}
.items td:nth-child(3) {width:10%;}
.items td:nth-child(4) {width:20%;}
.items tr:first-child td {font-size:11px;font-weight:bold;letter-spacing:1px;background:#132927;color:white;padding:12px 0;}
.items td:first-child,.items tr:first-child td:first-child {padding-left:12px;}
.items td:last-child,.items tr:first-child td:last-child {padding-right:12px;}
.sum {background:#ccf3ca;font-weight:bold;font-size:29px;margin-top:16px;}
.sum td {padding:20px 16px;}
.note {margin-top:68px;font-size:14px;}
.footer {border-top:1px solid #132927;margin-top:52px;padding-top:16px;font-size:13px;}
</style></head><body>
<table><tr><td class="brand">North Studio</td><td class="code">${id}</td></tr></table>
<h1>Invoice</h1>
<table class="details"><tr><td><div class="label">BILL TO</div><b>Fieldwork Press</b><br>Portland, OR</td>
<td><div class="label">ISSUED</div>December 15, 2026</td><td class="right"><div class="label">DUE</div>January 14, 2027</td></tr></table>
<table class="items"><tr><td>NO.</td><td>SERVICE</td><td>QTY</td><td>RATE</td><td>AMOUNT</td></tr>
${rows.map(row=>'<tr>'+row.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')}</table>
<table class="sum"><tr><td>Amount due</td><td class="right">${total}</td></tr></table>
<div class="note"><div class="label">PAYMENT TERMS</div>Payment is due in 30 days. Please include ${id} with your payment.</div>
<div class="footer">North Studio &nbsp; / &nbsp; accounts@example.com &nbsp; / &nbsp; All amounts in USD</div>
</body></html>`};
}
export const options = {format:'A4',printBackground:true,tagged:false,margin:{top:'16mm',left:'16mm',right:'16mm',bottom:'16mm'}};
