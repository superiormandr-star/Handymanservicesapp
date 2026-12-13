export function pdfBytes({title='Project estimate',scope='',answer='',date=new Date()}={}) {
 const toAscii=x=>String(x??'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[–—]/g,'-').replace(/[‘’]/g,"'").replace(/[“”]/g,'"').replace(/×/g,' x ').replace(/³/g,'3').replace(/²/g,'2').replace(/·/g,' | ').replace(/[^\x20-\x7e\n]/g,' ');
 const wrap=(text,max=81)=>{
   const out=[];
   for(const paragraph of toAscii(text).slice(0,16000).split('\n')){
      let row='';
      for(const raw of paragraph.trim().split(/\s+/)){
        let word=raw;
        while(word.length>max){if(row){out.push(row);row='';}out.push(word.slice(0,max));word=word.slice(max);}
        if(row.length+word.length+1>max){out.push(row);row=word;}else row+=(row?' ':'')+word;
      }
      out.push(row);
   }
   return out;
 };
 const esc=s=>toAscii(s).replace(/[\\()]/g,x=>'\\'+x).replace(/\n/g,' ');
 const lines=[...(scope?['PROJECT SCOPE',...wrap(scope),'']:[]),'ESTIMATE DETAILS',...wrap(answer),'','Draft only. Verify site conditions, unpriced items and rates before quoting.'];
 const pages=[];for(let i=0;i<lines.length;i+=43)pages.push(lines.slice(i,i+43));
 const objs=['','<< /Type /Catalog /Pages 2 0 R >>','', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>','<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>'];
 const nodes=[];
 const line=(x,y,t,font='F1',size=11)=>`BT /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${esc(t)}) Tj ET\n`;
 const formatted=new Intl.DateTimeFormat('en-US',{year:'numeric',month:'short',day:'numeric',timeZone:'America/Los_Angeles'}).format(date);
 for(let i=0;i<pages.length;i++){
   const pid=objs.length,cid=pid+1;nodes.push(pid);
   let stream='0.04 0.12 0.24 rg 0 679 612 113 re f\n0.85 0.66 0.29 rg 0 678 612 3 re f\n1 1 1 rg\n';
   stream+=line(42,754,'SUPERIOR PROCONNECT','F2',14);
   stream+=line(42,725,toAscii(title).slice(0,58),'F2',Math.min(20,Math.floor(522/(Math.max(1,toAscii(title).slice(0,58).length)*0.88))));
   stream+=line(42,700,'DRAFT ESTIMATE  |  '+formatted);
   stream+='0.08 0.12 0.2 rg\n';
   pages[i].forEach((text,j)=>{stream+=line(42,650-j*13.6,text,/^(PROJECT SCOPE|ESTIMATE DETAILS)$/.test(text)?'F2':'F3',10.5);});
   stream+=line(42,44,'Owner draft - not sent or approved','F1',9);
   stream+=line(476,44,'Page '+(i+1)+' of '+pages.length,'F1',9);
   objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${cid} 0 R >>`);
   objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
 }
 objs[2]=`<< /Type /Pages /Count ${nodes.length} /Kids [${nodes.map(n=>n+' 0 R').join(' ')}] >>`;
 let pdf='%PDF-1.4\n';const offsets=[0];
 for(let n=1;n<objs.length;n++){offsets.push(pdf.length);pdf+=n+' 0 obj\n'+objs[n]+'\nendobj\n';}
 const start=pdf.length;
 pdf+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n';
 return new TextEncoder().encode(pdf);
}
export function downloadEstimatePdf(input) {
 const blob=new Blob([pdfBytes(input)],{type:'application/pdf'});
 const url=URL.createObjectURL(blob),a=document.createElement('a');
 a.href=url;a.download='Superior-Draft-Estimate.pdf';document.body.append(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),30000);
}
