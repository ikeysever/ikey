// Retired permanently. Old LINE reminder delivery is not a fallback.
Deno.serve(()=>new Response(JSON.stringify({ok:false,reason:'retired_use_web_push'}),{status:410,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}}));
