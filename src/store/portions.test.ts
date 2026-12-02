import { describe, expect, it } from 'vitest';
import { useStore } from './index';

describe('uploading a portions list', () => {
  it('marks listed chapters in portion, adds new ones and subjects, and the rest of a subject goes out', () => {
    const st = useStore.getState();
    st.resetAll();
    const sci = useStore.getState().subjects.find((x) => x.name === 'Science')!;
    useStore.setState({ subjects: useStore.getState().subjects.map((x) => (x.id === sci.id ? { ...x, chapters: [{ id: 'old', subjectId: x.id, number: 1, title: 'Light', weight: 1, portionStatus: 'in', doneDates: [] }] } : x)) });
    useStore.getState().applyPortions([
      { name: 'Science', chapters: [{ number: 3, title: 'The Cell' }, { number: 4, title: 'Plants' }] },
      { name: 'History & Civics', chapters: [{ number: 7, title: 'The Magadha Empire' }] },
    ]);
    const s = useStore.getState();
    const science = s.subjects.find((x) => x.name === 'Science')!;
    expect(science.chapters.map((c) => [c.title, c.portionStatus])).toEqual([['Light', 'out'], ['The Cell', 'in'], ['Plants', 'in']]);
    const hist = s.subjects.find((x) => x.name === 'History & Civics')!;
    expect(hist.chapters.map((c) => c.title)).toEqual(['The Magadha Empire']);
    expect(hist.kind).toBe('memory');
  });
  it('new children start without any school chapters', () => {
    useStore.getState().resetAll();
    expect(useStore.getState().subjects.every((x) => x.chapters.length === 0)).toBe(true);
    expect(useStore.getState().customBanks ?? []).toEqual([]);
  });
});
