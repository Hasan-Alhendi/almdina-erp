from almdina_erp.almdina_erp.domain.cutting.v1_foundation import ProblemContext, Deadline, CandidateStore, run_operators


def test_exchange_isolated_and_rejected_partial():
    from almdina_erp.tests.test_v1_safety import fixture
    context, plan = fixture()
    store = CandidateStore(context)
    canonical = CandidateStore(context)
    assert canonical.offer(plan, "seed", (), Deadline(10))
    expected = canonical.snapshot()[0].plan
    def seed(ctx, budget, candidates):
        assert not candidates
        yield plan
    def repair(ctx, budget, candidates):
        candidates[0].plan['sheets'].clear()
        yield candidates[0].plan
    trace = run_operators(context, Deadline(10), store, [('seed', seed), ('repair', repair)])
    assert len(store.snapshot()) == 1
    # Compare the accepted canonical plan, not raw producer metrics.
    assert store.snapshot()[0].plan == expected
    assert trace[-1]['rejected'] == 1


def test_cancel_and_context_isolation():
    from almdina_erp.tests.test_v1_safety import fixture
    original, _ = fixture()
    pieces, settings = original.read()
    context = ProblemContext.capture(pieces, settings)
    pieces[0]['id'] = 2
    assert context.read()[0][0]['id'] == 1
    store = CandidateStore(context, lambda plan: True)
    def forbidden(*args):
        raise AssertionError('cancelled operator entered')
    assert run_operators(context, Deadline(10, cancelled=lambda: True), store, [('x', forbidden)]) == []
