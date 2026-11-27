import { useT } from '@gone/shared/i18n'
import { Message, Screen, Section } from '../../components/Screen'

// Ported in T-12 / T-13 (TASKS.md)
export default function Placeholder() {
  const t = useT()
  return (
    <Screen title={t('tab.stops')}>
      <Section>
        <Message>Coming soon</Message>
      </Section>
    </Screen>
  )
}
