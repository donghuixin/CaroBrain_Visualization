"""Read-only local preview. Exposes the selected viewer only, never raw subject images."""
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlsplit
import argparse, re, shutil, json
from pathlib import Path
root=Path(__file__).resolve().parents[1]
cli=argparse.ArgumentParser()
cli.add_argument('--version',default='v1')
cli.add_argument('--port',default=8791,type=int)
cli.add_argument('--check',action='store_true',help='Check the selected release without serving it')
args=cli.parse_args()
if not re.fullmatch(r'v[0-9]+',args.version):raise SystemExit('Use a version such as v1')
cfg=root/'config/neuro'/(args.version+'.json')
if not cfg.resolve().is_relative_to(root):raise SystemExit('Unexpected configuration path')
config=json.loads(cfg.read_text(encoding='utf8'))
def version(key):
    name=config.get(key,args.version)
    if not re.fullmatch(r'v[0-9]+',name):raise SystemExit('Invalid version')
    return name
src=root/'src/web/neuro'/version('viewerVersion')
data=root/'assets/prepared/neuro'/version('dataVersion')
three=root/'src/web/node_modules/three'
routes={'/':src/'index.html','/index.html':src/'index.html','/style.css':src/'style.css','/viewer.js':src/'viewer.js','/scene.json':root/'config/neuro'/(args.version+'.json'),
        '/three.module.js':three/'build/three.module.js','/three.core.js':three/'build/three.core.js',
        '/OrbitControls.js':three/'examples/jsm/controls/OrbitControls.js'}
for key in ['brain','flow','traces']:
    for suffix in ('.json','.bin'):
        name=key+suffix
        routes['/data/'+name]=data/name
if 'atlasVersion' in config:
    anatomy=root/'assets/prepared/neuro'/version('atlasVersion')
    routes.update({'/data/atlas.bin':anatomy/'atlas.bin','/data/atlas.json':anatomy/'atlas.json',
                   '/head.js':src/'head.js','/base.css':root/'src/web/neuro/v1/style.css',
                   '/atlas-license.txt':root/'assets/source/License.txt'})
for path in routes.values():
    if not path.is_file() or not path.resolve().is_relative_to(root):raise SystemExit('Missing or unsafe '+str(path))
if args.check:
    print(args.version,'viewer',src.name,'assets',data.name,len(routes),'local routes')
    raise SystemExit(0)
class View(BaseHTTPRequestHandler):
    def do_GET(self):
        url=urlsplit(self.path).path
        path=routes.get(url)
        if not path or not path.is_file() or not path.resolve().is_relative_to(root):
            self.send_error(404);return
        self.send_response(200)
        self.send_header('Content-Type',{'.css':'text/css','.js':'text/javascript','.html':'text/html; charset=utf-8','.json':'application/json','.txt':'text/plain; charset=utf-8'}.get(path.suffix,'application/octet-stream'))
        self.send_header('Content-Length',str(path.stat().st_size))
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.end_headers()
        try:
            with path.open('rb') as f:shutil.copyfileobj(f,self.wfile)
        except (ConnectionError,OSError):pass
    def log_message(self,*args):pass
with ThreadingHTTPServer(('127.0.0.1',args.port),View) as server:
    print('http://127.0.0.1:%d/'%args.port,flush=True)
    server.serve_forever()
