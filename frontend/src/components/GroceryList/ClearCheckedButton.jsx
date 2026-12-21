import { useState } from 'react'
import useStore from '../../store/useStore'
import { Spinner } from '../LoadingSpinner'

export default function ClearCheckedButton({ count }) {
  const deleteCheckedItems = useStore((s) => s.deleteCheckedItems)
  const [clearing, setClearing] = useState(false)

  const handleClear = async () => {
    if (!window.confirm(`Clear ${count} ticked item${count === 1 ? '' : 's'}?`)) return
    setClearing(true)
    try {
      await deleteCheckedItems()
    } catch (err) {
      console.error('Failed to clear ticked items:', err)
    } finally {
      setClearing(false)
    }
  }

  return (
    <button
      onClick={handleClear}
      disabled={clearing}
      className="mt-4 w-full h-[46px] rounded-[14px] bg-soft text-[15px] font-semibold flex items-center justify-center gap-2 disabled:opacity-50 animate-fade-in"
    >
      {clearing && <Spinner size={14} />}
      Clear {count} ticked
    </button>
  )
}
