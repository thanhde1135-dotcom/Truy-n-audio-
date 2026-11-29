export default {
 async fetch(request, env) {
  const origin=request.headers.get("Origin")||"*";
  const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"GET,POST,OPTIONS","Access-Control-Allow-Headers":"Content-Type,Authorization","Vary":"Origin"};
  if(request.method==="OPTIONS") return new Response(null,{headers});
  const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{...headers,"Content-Type":"application/json"}});
  try {
   if(env.APP_TOKEN && request.headers.get("Authorization")!=="Bearer "+env.APP_TOKEN) return json({error:"Unauthorized"},401);
   const u=new URL(request.url);
   if(u.pathname==="/health") return json({ok:true,service:"novel-audio-worker",providers:{jina:true,gemini:!!env.GEMINI_API_KEY,openai:!!env.OPENAI_API_KEY,fpt:!!env.FPT_API_KEY,fastapi:!!env.FASTAPI_URL}});
   if(request.method!=="POST") return json({error:"Method not allowed"},405);
   const body=await request.json();
   if(u.pathname==="/api/extract") {
    const target=String(body.url||"");
    if(!/^https?:\/\//i.test(target)) return json({error:"URL không hợp lệ"},400);
    let host; try{host=new URL(target).hostname.toLowerCase()}catch{return json({error:"URL không hợp lệ"},400)}
    if(["localhost","127.0.0.1","0.0.0.0"].includes(host)||host.endsWith(".local")) return json({error:"Địa chỉ nội bộ không được phép"},400);
    // First attempt: Jina Reader. Optional FastAPI/Crawl4AI fallback.
    let text="", title="";
    try {
     const r=await fetch("https://r.jina.ai/"+target,{headers:{"Accept":"application/json",...(env.JINA_API_KEY?{"Authorization":"Bearer "+env.JINA_API_KEY}:{})}});
     if(!r.ok) throw new Error("Jina HTTP "+r.status);
     const raw=await r.text();
     try {const j=JSON.parse(raw);text=j.data?.content||j.content||raw;title=j.data?.title||j.title||"";} catch{text=raw;}
     if(text.length<120) throw new Error("Nội dung trích xuất quá ngắn");
    } catch(e) {
     if(!env.FASTAPI_URL) return json({error:"Jina Reader không lấy được trang; chưa cấu hình FASTAPI_URL để thử Crawl4AI. "+e.message},502);
     const r=await fetch(env.FASTAPI_URL.replace(/\/$/,"")+"/extract",{method:"POST",headers:{"Content-Type":"application/json",...(env.FASTAPI_TOKEN?{"Authorization":"Bearer "+env.FASTAPI_TOKEN}:{})},body:JSON.stringify({url:target})});
     if(!r.ok) return json({error:"Crawl4AI lỗi HTTP "+r.status},502);
     const j=await r.json();text=j.text||"";title=j.title||"";
    }
    text=text.replace(/\n{3,}/g,"\n\n").trim();
    return json({title,chapter:"",text,characters:text.length,source:"Jina Reader / Crawl4AI fallback"});
   }
   if(u.pathname==="/api/translate") {
    const text=String(body.text||""); if(!text.trim()) return json({error:"Thiếu văn bản"},400);
    const glossary=String(body.glossary||"");
    const prompt=`Bạn là biên dịch viên tiểu thuyết Trung-Việt. Dịch đầy đủ nội dung sang tiếng Việt tự nhiên, không tóm tắt, không bỏ đoạn. Văn phong: ${body.style||"Truyện tự nhiên, dễ nghe"}. Giữ nhất quán tên riêng và thuật ngữ theo từ điển sau:\n${glossary}\nChỉ trả về bản dịch, không giải thích.\n\nVĂN BẢN:\n${text}`;
    if(body.provider==="gemini") {
     if(!env.GEMINI_API_KEY) return json({error:"Thiếu GEMINI_API_KEY trên Worker"},503);
     const model=env.GEMINI_MODEL||"gemini-2.5-flash";
     const r=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${env.GEMINI_API_KEY}`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({contents:[{parts:[{text:prompt}]}],generationConfig:{temperature:0.25}})});
     const j=await r.json();if(!r.ok)return json({error:j.error?.message||"Gemini API error"},502);
     return json({text:(j.candidates?.[0]?.content?.parts||[]).map(p=>p.text||"").join("")});
    }
    if(body.provider==="openai"||body.provider==="custom") {
     const key=body.provider==="custom"?env.CUSTOM_TRANSLATE_API_KEY:env.OPENAI_API_KEY;
     const endpoint=body.provider==="custom"?(env.CUSTOM_TRANSLATE_BASE_URL||"https://api.openai.com/v1"): "https://api.openai.com/v1";
     if(!key)return json({error:"Thiếu API key dịch tương ứng trên Worker"},503);
     const r=await fetch(endpoint.replace(/\/$/,"")+"/chat/completions",{method:"POST",headers:{"Authorization":"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({model:env.OPENAI_TRANSLATE_MODEL||"gpt-4.1-mini",messages:[{role:"user",content:prompt}],temperature:0.25})});
     const j=await r.json();if(!r.ok)return json({error:j.error?.message||"Translation API error"},502);
     return json({text:j.choices?.[0]?.message?.content||""});
    }
    return json({error:"Provider dịch chưa được hỗ trợ"},400);
   }
   if(u.pathname==="/api/tts") {
    const text=String(body.text||"");if(!text.trim())return json({error:"Thiếu văn bản"},400);
    if(body.provider==="openai") {
     if(!env.OPENAI_API_KEY)return json({error:"Thiếu OPENAI_API_KEY trên Worker"},503);
     const r=await fetch("https://api.openai.com/v1/audio/speech",{method:"POST",headers:{"Authorization":"Bearer "+env.OPENAI_API_KEY,"Content-Type":"application/json"},body:JSON.stringify({model:env.OPENAI_TTS_MODEL||"gpt-4o-mini-tts",input:text,voice:body.voice||"alloy",response_format:body.format==="wav"?"wav":"mp3",speed:Math.min(2,Math.max(.5,Number(body.speed)||1))})});
     if(!r.ok)return json({error:"OpenAI TTS HTTP "+r.status+": "+(await r.text()).slice(0,500)},502);
     return new Response(r.body,{headers:{...headers,"Content-Type":body.format==="wav"?"audio/wav":"audio/mpeg","Content-Disposition":"attachment; filename=chapter.mp3"}});
    }
    if(body.provider==="fpt") {
     if(!env.FPT_API_KEY)return json({error:"Thiếu FPT_API_KEY trên Worker"},503);
     const speed=Math.max(-3,Math.min(3,Math.round(((Number(body.speed)||1)-1)*3)));
     const r=await fetch("https://api.fpt.ai/hmi/tts/v5",{method:"POST",headers:{"api_key":env.FPT_API_KEY,"voice":body.voice||"banmai","speed":String(speed),"format":"mp3","Content-Type":"text/plain"},body:text});
     if(!r.ok)return json({error:"FPT TTS HTTP "+r.status},502);
     const j=await r.json();if(!j.async)return json({error:"FPT không trả URL audio"},502);
     return json({status:"processing",audio_url:j.async,request_id:j.request_id||null,notice:"FPT trả URL xử lý bất đồng bộ. Hãy tải audio sau khi nhà cung cấp hoàn tất."},202);
    }
    if(body.provider==="custom") return json({error:"Custom TTS chưa được bật trong Worker mẫu. Tích hợp adapter riêng ở đây."},501);
    return json({error:"TTS provider không hợp lệ"},400);
   }
   return json({error:"Not found"},404);
  } catch(e){return json({error:e.message||"Internal error"},500)}
 }
};
