import { readLocal, writeLocal } from '../lib/localStorage';
import { Modal } from './Modal';
import '../styles/visual-stats.css';

const KEY = 'echo:tutorial_done';
export const isTutorialDone = () => readLocal(() => !!localStorage.getItem(KEY), false);
export const markTutorialDone = () => writeLocal(() => localStorage.setItem(KEY, '1'));

interface Props {
  onDone: () => void;
  onStart: () => void;
}

export function Tutorial({ onDone, onStart }: Props) {
  const finish = () => {
    markTutorialDone();
    onDone();
  };

  return (
    <Modal className="tutorial-visual tutorial-dim fixed inset-0 items-center justify-center p-4"
      titleId="tutorial-title" descriptionId="tutorial-description" onClose={finish}>
      <div className="tutorial-card w-full max-w-sm overflow-y-auto rounded-2xl border border-theme-border bg-bg p-5">
        <h2 id="tutorial-title" className="mb-2 text-xl font-black text-accent">先玩一局看看</h2>
        <p id="tutorial-description" className="mb-4">先試玩一局。想用自己的題目，可以到「題庫管理」加入。</p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button onClick={() => { finish(); onStart(); }}
            className="tutorial-next rounded-xl bg-accent px-4 py-2 font-bold text-accent-fg">
            開始第一局
          </button>
          <button onClick={finish} className="tutorial-skip text-fg-dim">先看選單</button>
        </div>
      </div>
    </Modal>
  );
}
