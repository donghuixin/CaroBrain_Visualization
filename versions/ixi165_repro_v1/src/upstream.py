"""Fetch the pinned upstream library source, comparing any existing files byte for byte."""
import urllib.request,zipfile,io
from acquire import DIR,put
commit='928c046906687c1347bf5496b47325acd0b2c032'
url='https://codeload.github.com/INSIGNEO/openBF/zip/'+commit
def fetch():
    with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0'}),timeout=90) as r:
        data=r.read()
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        assert z.comment.decode()==commit and z.testzip() is None
        for k in z.namelist():
            name=k.split('/',1)[-1]
            if name in ('LICENSE','Project.toml') or (name.startswith('src/') and name.endswith('.jl')):
                put(DIR/'openBF'/name,z.read(k))
if __name__=='__main__':fetch()
