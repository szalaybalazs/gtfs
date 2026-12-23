import '../platform'
import { createRoot } from 'react-dom/client'
import '../index.css'
import { setLocaleSetting } from '@gone/shared/i18n'
import ReviewHungarian from './ReviewHungarian'

setLocaleSetting('hu')
createRoot(document.getElementById('root')!).render(<ReviewHungarian />)
