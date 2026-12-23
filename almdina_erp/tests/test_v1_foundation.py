from almdina_erp.almdina_erp.domain.cutting.v1_foundation import ProblemContext, Deadline, CandidateStore, run_operators


def test_exchange_isolated_and_rejected_partial():
    context = ProblemContext.capture([{'id': 1}], {'kerf': .3})
    store = CandidateStore(context, lambda plan: plan.get('complete') is True)
    def seed(ctx, budget, candidates):
        assert not candidates
        yield {'complete': True, 'value': 1}
    def repair(ctx, budget, candidates):
        assert candidates[0].plan['value'] == 1
        candidates[0].plan['value'] = 99
        yield {'complete': False}
        yield {'complete': True, 'value': 2}
    trace = run_operators(context, Deadline(10), store, [('seed', seed), ('repair', repair)])
    assert [c.plan['value'] for c in store.snapshot()] == [1, 2]
    assert store.snapshot()[1].parents == (1,)
    assert trace[-1]['accepted'] == 1


def test_cancel_and_context_isolation():
    pieces = [{'id': 1}]
    context = ProblemContext.capture(pieces, {'kerf': .3})
    pieces[0]['id'] = 2
    assert context.read()[0][0]['id'] == 1
    store = CandidateStore(context, lambda plan: True)
    def forbidden(*args):
        raise AssertionError('cancelled operator entered')
    assert run_operators(context, Deadline(10, cancelled=lambda: True), store, [('x', forbidden)]) == []
