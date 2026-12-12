"""Run the 32 public v3/v4/v5 cases. Separate process-local buffers per worker."""
from concurrent.futures import ThreadPoolExecutor,as_completed
from reproduce import RESULTS,ROOT,run,solve,np,re
import argparse
from pathlib import Path
CASES=[v+s for s in ['', '-occl-l-m1','-occl-ba','-occl-l-ica','-occl-l-m1-distal']+
       ['-'+x+'-pcom-'+y for x in ('baseline','occl-ba','occl-l-ica') for y in ('0.4','traced')] for v in ['v4','v5']]
CASES+=['v3','v3-occl-l-m1','v3-occl-ba','v3-occl-l-ica']+[
    'v3-'+x+'-pcom-'+y for x in ('baseline','occl-ba','occl-l-ica') for y in ('0.4','absent')]
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--batch',required=True)
    parser.add_argument('--jobs',type=int,default=5)
    parser.add_argument('--lib',default='bridge_c.dll')
    parser.add_argument('--verify-existing',action='store_true',help='Re-solve existing files in memory and verify exact agreement')
    parser.add_argument('--versions',nargs='+',choices=['v3','v4','v5'],default=['v3','v4','v5'])
    args=parser.parse_args()
    if not re.fullmatch('[A-Za-z0-9_-]+',args.batch) or Path(args.lib).name!=args.lib:raise ValueError('Invalid path')
    lib=ROOT/'tools'/args.lib
    def one(ver):
        dst=RESULTS/args.batch/(ver+'.npz')
        if dst.exists() and args.verify_existing:
            same=solve(ver,lib)
            with np.load(dst) as old:
                for k in ('t','SI','labels','cycles','loss'):
                    if not np.array_equal(old[k],same[k]):raise ValueError('different '+ver+' '+k)
            print('verified identical:',ver,flush=True)
        elif dst.exists():print('skipping existing',ver,flush=True)
        else:run(ver,dst,lib)
    failed=[]
    with ThreadPoolExecutor(args.jobs) as pool:
        todo={pool.submit(one,v):v for v in CASES if v[:2] in args.versions}
        for ft in as_completed(todo):
            try:ft.result()
            except Exception as e:
                import traceback
                failed.append(todo[ft]);print('failed:',todo[ft],repr(e),flush=True);traceback.print_exc()
    if failed:raise RuntimeError(failed)
if __name__=='__main__':
    main()
