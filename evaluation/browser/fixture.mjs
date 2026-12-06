import { createServer } from 'node:http';
import { once } from 'node:events';

export async function startFixture() {
  const server=createServer((request,response)=>{
    const route=request.url.split('?')[0];
    if(route==='/slow')return;
    if(route==='/unavailable'){response.writeHead(503).end('Unavailable');return;}
    if(route==='/favicon.ico'){response.writeHead(204).end();return;}
    response.writeHead(200,{'content-type':'text/html; charset=utf-8',
      'content-security-policy':"default-src 'none'; script-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'"});
    response.end(`<!doctype html><html lang="en"><title>Browser verification</title>
      <h1>Browser verification</h1>
      <form><label for="name">Name</label><input id="name" autocomplete="off">
      <button type="submit" id="check">Save</button></form>
      <div id="result" role="status">Ready</div>
      <script>
        ${route==='/page-error'?"queueMicrotask(() => { throw Error('fixture-page-error'); });":''}
        document.querySelector('form').addEventListener('submit',event=>{
          event.preventDefault();
          ${route==='/broken'?'return;':''}
          const name=document.querySelector('#name').value.trim();
          document.querySelector('#result').textContent=name?'Saved '+name:'Enter a name';
          if(name) console.log('fixture-saved');
        });
      </script></html>`);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return {origin:'http://127.0.0.1:'+server.address().port,
    async close(){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}};
}
