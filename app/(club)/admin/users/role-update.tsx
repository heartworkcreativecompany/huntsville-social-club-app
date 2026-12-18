'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  buttonPrimaryClassName,
  inputClassName,
} from '@/lib/event-labels'
import { updateMemberRole } from './actions'

type RoleUpdateProps = {
  userId: string
  currentRole: string
}

export default function RoleUpdate({ userId, currentRole }: RoleUpdateProps) {
  const router = useRouter()
  const [role, setRole] = useState(currentRole || 'member')
  const [message, setMessage] = useState('')

  const handleSave = async () => {
    setMessage('Saving...')

    const result = await updateMemberRole(userId, role)
    if (result.error) {
      setMessage(result.error)
      return
    }

    setMessage('Role updated.')
    router.refresh()
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <select
        value={role}
        onChange={(e) => setRole(e.target.value)}
        className={inputClassName}
      >
        <option value="member">Member</option>
        <option value="host">Host</option>
        <option value="admin">Admin</option>
      </select>
      <button type="button" onClick={handleSave} className={buttonPrimaryClassName}>
        Save role
      </button>
      {message ? (
        <span className="text-sm text-muted-foreground">{message}</span>
      ) : null}
    </div>
  )
}
