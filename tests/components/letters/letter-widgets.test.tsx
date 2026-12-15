import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi, describe, it, expect } from 'vitest'
import ChannelSendButton from '@/components/letters/ChannelSendButton'
import { type ChannelSend } from '@/types'
import LettersListSkeleton from '@/components/letters/LettersListSkeleton'
import { TableSkeleton } from '@/components/ui/table-skeleton'
import SmsBodyEditor from '@/components/letters/SmsBodyEditor'

describe('ChannelSendButton', () => {
  const email: ChannelSend = {
    kind: 'email', enabled: true, bodyText: 'plain', unavailableCount: 0,
    mailtoUrl: 'mailto:a@b.c', gmailUrl: 'https://mail.google.com/x', renderedHtml: '<p>hi</p>',
  }
  const sms: ChannelSend = {
    kind: 'sms', enabled: true, bodyText: 'קצר', unavailableCount: 0,
    recipients: [
      { contactId: 1, displayName: 'דן', photoUrl: null, url: 'sms:+9725?&body=x' },
      { contactId: 2, displayName: 'מיכל', photoUrl: null, url: 'sms:+9726?&body=x' },
    ],
  }
  const noop = () => {}

  describe('ChannelSendButton', () => {
    it('email: one visible send button; Gmail and copy live in the menu', async () => {
      const onGmail = vi.fn()
      const onPrimary = vi.fn()
      const u = userEvent.setup({ delay: null })
      render(<ChannelSendButton channel={email} onPrimary={onPrimary} onGmail={onGmail} onCopy={noop} onRecipient={noop} copied={false} />)

      // the alternates are not visible controls until the menu is opened
      expect(screen.queryByRole('menuitem', { name: /Gmail/ })).not.toBeInTheDocument()

      await u.click(screen.getByRole('button', { name: /שליחה במייל/ }))
      expect(onPrimary).toHaveBeenCalled()

      await u.click(screen.getByRole('button', { name: /אפשרויות/ }))
      await u.click(screen.getByRole('menuitem', { name: /Gmail/ }))
      expect(onGmail).toHaveBeenCalled()
    })

    it('sms: the primary button opens the recipient menu and picking one fires onRecipient', async () => {
      const onRecipient = vi.fn()
      const u = userEvent.setup({ delay: null })
      render(<ChannelSendButton channel={sms} onPrimary={noop} onGmail={noop} onCopy={noop} onRecipient={onRecipient} copied={false} />)

      await u.click(screen.getByRole('button', { name: /שליחה/ }))
      await u.click(screen.getByRole('menuitem', { name: /דן/ }))
      expect(onRecipient).toHaveBeenCalledWith(expect.objectContaining({ contactId: 1 }))
    })

    it('closes the menu on Escape', async () => {
      const u = userEvent.setup({ delay: null })
      render(<ChannelSendButton channel={sms} onPrimary={noop} onGmail={noop} onCopy={noop} onRecipient={noop} copied={false} />)
      await u.click(screen.getByRole('button', { name: /שליחה/ }))
      expect(screen.getByRole('menuitem', { name: /דן/ })).toBeInTheDocument()
      await u.keyboard('{Escape}')
      expect(screen.queryByRole('menuitem', { name: /דן/ })).not.toBeInTheDocument()
    })
  })
})

describe('LettersSkeletons', () => {
  // A skeleton block is a decorative div (aria-hidden) with the pulse class.
  const skeletons = (root: HTMLElement) => root.querySelectorAll('[data-slot="skeleton"]')

  describe('structural skeletons', () => {
    it('LettersListSkeleton mirrors the card list with a status role and N cards', () => {
      const { container } = render(<LettersListSkeleton count={3} />)
      expect(screen.getByRole('status')).toBeInTheDocument()
      // each card has 4 skeleton blocks (title, meta, 2 tag chips) → 3 cards = 12
      expect(skeletons(container)).toHaveLength(12)
    })

    it('TableSkeleton renders a header + rows×cols cells with a status role', () => {
      const { container } = render(<TableSkeleton rows={4} cols={6} />)
      expect(screen.getByRole('status')).toBeInTheDocument()
      // (header + 4 rows) × 6 cols = 30 cells
      expect(skeletons(container)).toHaveLength(30)
    })

    it('TableSkeleton can omit the header', () => {
      const { container } = render(<TableSkeleton rows={2} cols={2} header={false} />)
      expect(skeletons(container)).toHaveLength(4) // 2 rows × 2 cols, no header
    })
  })
})

describe('SmsBodyEditor', () => {
  describe('SmsBodyEditor', () => {
    it('shows Hebrew UCS-2 segment info and flags over-limit', async () => {
      const onChange = vi.fn()
      const { rerender } = render(<SmsBodyEditor value="" onChange={onChange} channelLabel="SMS" mode="sms" maxSegments={3} />)
      // 210 Hebrew chars = 4 segments (67/seg after the first) → over the 3-segment cap
      rerender(<SmsBodyEditor value={'ש'.repeat(210)} onChange={onChange} channelLabel="SMS" mode="sms" maxSegments={3} />)
      expect(screen.getByTestId('sms-encoding')).toHaveTextContent(/ucs2|UCS-2/i)
      expect(screen.getByTestId('sms-over-limit')).toBeInTheDocument()
    })

    it('emits typed text', async () => {
      const onChange = vi.fn()
      render(<SmsBodyEditor value="" onChange={onChange} channelLabel="SMS" mode="sms" />)
      await userEvent.type(screen.getByRole('textbox'), 'hi')
      expect(onChange).toHaveBeenCalled()
    })
  })
})
