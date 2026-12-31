import { useLayoutEffect, useRef, type ReactNode } from 'react';

interface Props {
  className: string;
  titleId: string;
  descriptionId?: string;
  onClose: () => void;
  onForceClose?: () => void;   // 瀏覽器已經自己關掉對話框時，整個收掉（預設同 onClose）
  dismissOnBackdrop?: boolean;
  children: ReactNode;
}

export function Modal({ className, titleId, descriptionId, onClose, onForceClose, dismissOnBackdrop, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const forceClose = useRef(onClose);
  useLayoutEffect(() => { forceClose.current = onForceClose ?? onClose; });
  useLayoutEffect(() => {
    const dialog = ref.current!;
    // 原生對話框會限制焦點，關閉時交還焦點給開啟按鈕。
    dialog.showModal();
    // 還沒碰過畫面、或連按兩次 Esc／返回時，瀏覽器不讓網頁攔下，會直接關掉；畫面要跟著收掉。
    const closed = () => { if (!dialog.open) forceClose.current(); };
    dialog.addEventListener('close', closed);
    return () => { dialog.removeEventListener('close', closed); dialog.close(); };
  }, []);

  return (
    <dialog ref={ref} className={`echo-dialog ${className}`}
      aria-labelledby={titleId} aria-describedby={descriptionId}
      onClick={dismissOnBackdrop ? (event) => { if (event.target === event.currentTarget) onClose(); } : undefined}
      onCancel={(event) => {
        if (event.target !== event.currentTarget || !event.cancelable) return;
        event.preventDefault();
        onClose();
      }}>
      {children}
    </dialog>
  );
}
