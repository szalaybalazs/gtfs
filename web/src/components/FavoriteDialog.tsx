import { favoriteId, useFavorites, type FavoriteDraft } from '@gone/shared/favorites'
import { useT, type MessageKey } from '@gone/shared/i18n'
import Dialog from './Dialog'
import { FavoritePreview } from './FavoriteCards'
import { StarIcon } from './Icons'

const TITLES: Record<FavoriteDraft['kind'], MessageKey> = {
  line: 'fav.kind.line',
  lineStop: 'fav.kind.lineStop',
  stop: 'fav.kind.platform',
  lines: 'fav.kind.lines',
  station: 'fav.kind.station',
}

/** What to save: each option shows a live preview of how it will look on the home screen, and toggles on tap. */
export default function FavoriteDialog({ options, onClose }: { options: FavoriteDraft[]; onClose: () => void }) {
  const t = useT()
  const { has, toggle } = useFavorites()
  return (
    <Dialog label={t('fav.add')} title={<h2>{t('fav.add')}</h2>} onClose={onClose}>
      {/* (room for the chosen one's ring) */}
      <ul className="space-y-2 p-0.5">
        {options.map((option) => {
          const saved = has(favoriteId(option))
          return (
            <li key={favoriteId(option)}>
              <button
                type="button"
                onClick={() => toggle(option)}
                aria-pressed={saved}
                className={`w-full overflow-hidden rounded-card bg-surface text-left ring-2 transition-shadow ${saved ? 'ring-accent' : 'ring-transparent'}`}
              >
                <div className="flex items-center justify-between px-gutter pt-3 text-note font-semibold text-secondary uppercase">
                  {t(TITLES[option.kind])}
                  <span className={`flex items-center gap-1 normal-case ${saved ? 'text-accent' : ''}`}>
                    <StarIcon filled={saved} className="h-4 w-4" />
                    {saved ? t('fav.saved') : t('fav.addShort')}
                  </span>
                </div>
                <FavoritePreview fav={option} />
              </button>
            </li>
          )
        })}
      </ul>
    </Dialog>
  )
}
