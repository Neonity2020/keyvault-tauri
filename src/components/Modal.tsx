import type { ReactNode } from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  title: string;
  onClose(): void;
  children: ReactNode;
  small?: boolean;
}

export default function Modal({ title, onClose, children, small }: ModalProps) {
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className={`modal${small ? ' modal-sm' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="关闭"><X /></button>
        </div>
        {children}
      </div>
    </div>
  );
}
