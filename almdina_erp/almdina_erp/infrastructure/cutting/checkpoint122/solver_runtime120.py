"""Initialize HiGHS once per isolated solver process before any LP/MIP.
SciPy/HiGHS retains global thread scheduler state. Mixing thread policies
can silently yield status 4. Never reset global state in a shared host.
"""
import os,warnings
from scipy.optimize import linprog,OptimizeWarning
_ready_pid=None
def ensure_single_thread():
    global _ready_pid
    if _ready_pid==os.getpid():return
    with warnings.catch_warnings():
        warnings.simplefilter('ignore',OptimizeWarning)
        x=linprog([1.0],A_ub=[[-1.0]],b_ub=[-1.0],bounds=(0,None),method='highs',options={'threads':1})
    if not x.success:
        raise RuntimeError(f'HiGHS scheduler must be initialized in a fresh dedicated worker: {x.status}: {x.message}')
    _ready_pid=os.getpid()
