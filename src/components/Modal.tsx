import { useLayoutEffect, useRef, type ReactNode } from 'react';

interface Props {
  className: string;
  titleId: string;
  descriptionId?: string;
  onClose: () => void;
  dismissOnBackdrop?: boolean;
  children: ReactNode;
}

export function Modal({ className, titleId, descriptionId, onClose, dismissOnBackdrop, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    // 原生對話框會限制焦點，關閉時交還焦點給開啟按鈕。
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog ref={ref} className={`echo-dialog ${className}`}
      aria-labelledby={titleId} aria-describedby={descriptionId}
      onClick={dismissOnBackdrop ? (event) => { if (event.target === event.currentTarget) onClose(); } : undefined}
      onCancel={(event) => { event.preventDefault(); onClose(); }}>
      {children}
    </dialog>
  );
}
