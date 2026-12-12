import Modal from './Modal';

export interface ConfirmState {
  title: string;
  message: string;
  okLabel: string;
}

interface Props {
  state: ConfirmState;
  onOk(): void;
  onCancel(): void;
}

export default function ConfirmModal({ state, onOk, onCancel }: Props) {
  return (
    <Modal title={state.title} onClose={onCancel} small>
      <p className="modal-intro">{state.message}</p>
      <div className="modal-foot">
        <button className="btn btn-ghost" type="button" onClick={onCancel}>取消</button>
        <button className="btn btn-danger" type="button" onClick={onOk} autoFocus>{state.okLabel}</button>
      </div>
    </Modal>
  );
}
