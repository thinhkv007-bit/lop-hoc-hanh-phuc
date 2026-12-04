import { useEffect, useMemo, useState } from 'react'
import { supabase } from './supabaseClient'

const LIKED_POSTS_STORAGE_KEY = 'lhhp_liked_announcements_v1'
const MAX_BULLETIN_IMAGES = 4

function parseBulletinImages(imageUrlField) {
  if (!imageUrlField) return []
  const raw = String(imageUrlField).trim()
  if (raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        return parsed.filter((u) => typeof u === 'string' && u.trim()).slice(0, MAX_BULLETIN_IMAGES)
      }
    } catch {
      // Fallback sang chuỗi đơn
    }
  }
  return [raw]
}

function readLikedIdsFromStorage() {
  try {
    const raw = localStorage.getItem(LIKED_POSTS_STORAGE_KEY)
    const arr = raw ? JSON.parse(raw) : []
    return Array.isArray(arr) ? arr.map(Number) : []
  } catch {
    return []
  }
}

function saveLikedIdsToStorage(ids) {
  try {
    localStorage.setItem(LIKED_POSTS_STORAGE_KEY, JSON.stringify(ids))
  } catch {
    // Bỏ qua nếu trình duyệt chặn localStorage
  }
}

function formatVNDate(ymd) {
  if (!ymd) return ''
  const clean = String(ymd).slice(0, 10)
  const [y, m, d] = clean.split('-')
  return !y || !m || !d ? ymd : `${d}/${m}/${y}`
}

function detectPostCategory(item) {
  const title = String(item?.title || '').trim()
  const upperTitle = title.toUpperCase()
  if (upperTitle.startsWith('[THÔNG BÁO]') || upperTitle.startsWith('THÔNG BÁO')) {
    return 'NOTICE'
  }
  if (
    upperTitle.startsWith('[HOẠT ĐỘNG]') ||
    upperTitle.startsWith('HOẠT ĐỘNG') ||
    Boolean(item?.image_url) ||
    Boolean(item?.video_url)
  ) {
    return 'ACTIVITY'
  }
  return 'NOTICE'
}

function getYoutubeEmbedUrl(rawUrl) {
  const url = String(rawUrl || '').trim()
  if (!url) return ''
  const shortMatch = url.match(/youtu\.be\/([a-zA-Z0-9_-]{6,})/)
  if (shortMatch) return `https://www.youtube.com/embed/${shortMatch[1]}`
  const watchMatch = url.match(/[?&]v=([a-zA-Z0-9_-]{6,})/)
  if (watchMatch) return `https://www.youtube.com/embed/${watchMatch[1]}`
  const embedMatch = url.match(/youtube\.com\/embed\/([a-zA-Z0-9_-]{6,})/)
  if (embedMatch) return `https://www.youtube.com/embed/${embedMatch[1]}`
  return ''
}

export default function ClassBulletinView({ classInfo, onBack }) {
  const [period, setPeriod] = useState('WEEK')
  const [categoryFilter, setCategoryFilter] = useState('ALL') // 'ALL' | 'NOTICE' | 'ACTIVITY'
  const [sortMode, setSortMode] = useState('NEWEST') // 'NEWEST' | 'MOST_HEARTS'
  const [loading, setLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState('')
  const [announcements, setAnnouncements] = useState([])
  const [topStudents, setTopStudents] = useState([])
  const [topGroups, setTopGroups] = useState([])
  const [rangeDates, setRangeDates] = useState({ start: '', end: '' })
  const [likedIds, setLikedIds] = useState(() => readLikedIdsFromStorage())
  const [pendingHeartIds, setPendingHeartIds] = useState([])
  const [lightboxImage, setLightboxImage] = useState(null)

  useEffect(() => {
    let active = true
    async function fetchBulletin() {
      if (!classInfo?.class_code) return
      setLoading(true)
      setErrorMsg('')
      try {
        const { data, error } = await supabase.rpc('get_class_bulletin_public', {
          p_class_code: classInfo.class_code,
          p_period: period,
        })
        if (error) throw error
        if (!data?.ok) {
          if (active) setErrorMsg(data?.error || 'Không tải được bảng tin của lớp.')
          return
        }
        if (active) {
          setAnnouncements(data.announcements || [])
          setTopStudents(data.top_students || [])
          setTopGroups(data.top_groups || [])
          setRangeDates({ start: data.start_date || '', end: data.end_date || '' })
        }
      } catch (err) {
        if (active) setErrorMsg('Lỗi tải bảng tin: ' + (err.message || 'Vui lòng thử lại.'))
      } finally {
        if (active) setLoading(false)
      }
    }
    fetchBulletin()
    return () => {
      active = false
    }
  }, [classInfo?.class_code, period])

  const categoryCounts = useMemo(() => {
    let notice = 0
    let activity = 0
    for (const item of announcements) {
      if (detectPostCategory(item) === 'ACTIVITY') activity += 1
      else notice += 1
    }
    return { all: announcements.length, notice, activity }
  }, [announcements])

  const displayedAnnouncements = useMemo(() => {
    const filtered = announcements.filter((item) => {
      if (categoryFilter === 'ALL') return true
      return detectPostCategory(item) === categoryFilter
    })

    return [...filtered].sort((a, b) => {
      const pinDiff = Number(Boolean(b.is_pinned)) - Number(Boolean(a.is_pinned))
      if (pinDiff !== 0) return pinDiff
      if (sortMode === 'MOST_HEARTS') {
        const heartDiff = (Number(b.hearts_count) || 0) - (Number(a.hearts_count) || 0)
        if (heartDiff !== 0) return heartDiff
      }
      return String(b.created_at || '').localeCompare(String(a.created_at || ''))
    })
  }, [announcements, categoryFilter, sortMode])

  async function handleToggleHeart(item) {
    const postId = Number(item.id)
    if (!classInfo?.class_code || pendingHeartIds.includes(postId)) return

    const alreadyLiked = likedIds.includes(postId)
    const delta = alreadyLiked ? -1 : 1
    const prevCount = Number(item.hearts_count) || 0
    const optimisticCount = Math.max(0, prevCount + delta)

    const nextLiked = alreadyLiked
      ? likedIds.filter((id) => id !== postId)
      : [...likedIds, postId]

    setLikedIds(nextLiked)
    saveLikedIdsToStorage(nextLiked)
    setAnnouncements((prev) =>
      prev.map((ann) => (Number(ann.id) === postId ? { ...ann, hearts_count: optimisticCount } : ann))
    )
    setPendingHeartIds((prev) => [...prev, postId])

    try {
      const { data, error } = await supabase.rpc('toggle_announcement_heart_public', {
        p_class_code: classInfo.class_code,
        p_announcement_id: postId,
        p_delta: delta,
      })
      if (error || !data?.ok) {
        setLikedIds(likedIds)
        saveLikedIdsToStorage(likedIds)
        setAnnouncements((prev) =>
          prev.map((ann) => (Number(ann.id) === postId ? { ...ann, hearts_count: prevCount } : ann))
        )
        return
      }
      setAnnouncements((prev) =>
        prev.map((ann) =>
          Number(ann.id) === postId ? { ...ann, hearts_count: Number(data.hearts_count) || 0 } : ann
        )
      )
    } catch {
      setLikedIds(likedIds)
      saveLikedIdsToStorage(likedIds)
      setAnnouncements((prev) =>
        prev.map((ann) => (Number(ann.id) === postId ? { ...ann, hearts_count: prevCount } : ann))
      )
    } finally {
      setPendingHeartIds((prev) => prev.filter((id) => id !== postId))
    }
  }

  const periodLabels = {
    WEEK: 'Tuần này',
    MONTH: 'Tháng này',
    SEM1: 'Học kì 1',
    SEM2: 'Học kì 2',
  }
  const medals = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣']

  return (
    <section className="dashboard-content">
      <div className="sub-nav" style={{ marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
        <div>
          <h2 style={{ margin: 0 }}>
            📰 Bảng tin của lớp {classInfo?.name || ''} ({classInfo?.school_year || '2026-2027'})
          </h2>
          <p className="subtitle" style={{ margin: '4px 0 0' }}>
            GVCN: <strong>{classInfo?.teacher_name || '—'}</strong> · Xem thông báo, hoạt động lớp &amp; vinh danh chung
          </p>
        </div>
        <button type="button" className="nav-back-btn" onClick={onBack}>
          ← Về trang chọn cổng
        </button>
      </div>

      {errorMsg && <div className="status-banner">{errorMsg}</div>}

      <div className="panel" style={{ marginBottom: '20px', borderLeft: '4px solid #f59e0b' }}>
        <div className="sub-nav" style={{ marginBottom: '12px', flexWrap: 'wrap', gap: '10px' }}>
          <div>
            <h3 style={{ margin: 0, color: '#92400e' }}>
              🏆 Vinh danh thi đua – {periodLabels[period]}
            </h3>
            {rangeDates.start && rangeDates.end && (
              <div style={{ fontSize: '13px', color: '#64748b', marginTop: '2px' }}>
                Khoảng thời gian: <strong>{formatVNDate(rangeDates.start)}</strong> – <strong>{formatVNDate(rangeDates.end)}</strong>
              </div>
            )}
          </div>

          <div className="filter-bar" style={{ margin: 0 }}>
            {(['WEEK', 'MONTH', 'SEM1', 'SEM2']).map((key) => (
              <button
                key={key}
                type="button"
                className={period === key ? 'filter-btn active' : 'filter-btn'}
                onClick={() => setPeriod(key)}
              >
                {periodLabels[key]}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div style={{ padding: '14px 0', color: '#64748b', fontSize: '14px' }}>Đang tổng hợp vinh danh...</div>
        ) : (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
              gap: '16px',
            }}
          >
            <div>
              <div style={{ fontWeight: 700, fontSize: '14px', color: '#0f172a', marginBottom: '8px' }}>
                🏅 Xếp hạng các Tổ ({periodLabels[period]})
              </div>
              {topGroups.length === 0 ? (
                <div style={{ fontSize: '13.5px', color: '#64748b' }}>Chưa có dữ liệu điểm trong kỳ này.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {topGroups.map((g, idx) => {
                    const pts = Number(g.total_points) || 0
                    return (
                      <div
                        key={g.group_number}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          background: idx === 0 ? '#fffbeb' : '#f8fafc',
                          border: idx === 0 ? '1px solid #fcd34d' : '1px solid #e2e8f0',
                          borderRadius: '8px',
                          padding: '9px 12px',
                          fontSize: '13.5px',
                        }}
                      >
                        <strong>
                          {medals[idx] || `#${idx + 1}`} Tổ {g.group_number}
                        </strong>
                        <strong style={{ color: pts >= 0 ? '#15803d' : '#b91c1c' }}>
                          {pts > 0 ? `+${pts}` : pts} điểm
                        </strong>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            <div>
              <div style={{ fontWeight: 700, fontSize: '14px', color: '#0f172a', marginBottom: '8px' }}>
                🌟 Học sinh tiêu biểu ({periodLabels[period]})
              </div>
              {topStudents.length === 0 ? (
                <div style={{ fontSize: '13.5px', color: '#64748b' }}>Chưa có dữ liệu điểm trong kỳ này.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {topStudents.map((st, idx) => {
                    const pts = Number(st.total_points) || 0
                    return (
                      <div
                        key={st.id || idx}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          background: idx === 0 ? '#f0fdf4' : '#f8fafc',
                          border: idx === 0 ? '1px solid #86efac' : '1px solid #e2e8f0',
                          borderRadius: '8px',
                          padding: '9px 12px',
                          fontSize: '13.5px',
                        }}
                      >
                        <div>
                          <span style={{ marginRight: '6px' }}>{medals[idx] || `#${idx + 1}`}</span>
                          <strong>{st.full_name}</strong>{' '}
                          <span style={{ color: '#64748b', fontSize: '12.5px' }}>(Tổ {st.group_number})</span>
                        </div>
                        <strong style={{ color: pts >= 0 ? '#15803d' : '#b91c1c' }}>
                          {pts > 0 ? `+${pts}` : pts} điểm
                        </strong>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="panel" style={{ borderLeft: '4px solid #0f766e' }}>
        <div className="sub-nav" style={{ marginBottom: '12px', flexWrap: 'wrap', gap: '10px' }}>
          <h3 style={{ margin: 0, color: '#0f766e' }}>
            📌 Thông báo &amp; Hoạt động của lớp ({displayedAnnouncements.length})
          </h3>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
            <div className="filter-bar" style={{ margin: 0 }}>
              <button
                type="button"
                className={categoryFilter === 'ALL' ? 'filter-btn active' : 'filter-btn'}
                onClick={() => setCategoryFilter('ALL')}
              >
                Tất cả ({categoryCounts.all})
              </button>
              <button
                type="button"
                className={categoryFilter === 'NOTICE' ? 'filter-btn active' : 'filter-btn'}
                onClick={() => setCategoryFilter('NOTICE')}
              >
                📢 Thông báo ({categoryCounts.notice})
              </button>
              <button
                type="button"
                className={categoryFilter === 'ACTIVITY' ? 'filter-btn active' : 'filter-btn'}
                onClick={() => setCategoryFilter('ACTIVITY')}
              >
                🎉 Hoạt động ({categoryCounts.activity})
              </button>
            </div>

            <select
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value)}
              aria-label="Sắp xếp bài đăng"
              style={{
                padding: '6px 10px',
                borderRadius: '8px',
                border: '1px solid #cbd5e1',
                background: '#ffffff',
                fontSize: '13px',
                fontWeight: 600,
                color: '#334155',
              }}
            >
              <option value="NEWEST">🕒 Mới nhất</option>
              <option value="MOST_HEARTS">❤️ Nhiều tim nhất</option>
            </select>
          </div>
        </div>

        {loading ? (
          <div style={{ padding: '14px 0', color: '#64748b', fontSize: '14px' }}>Đang tải bảng tin...</div>
        ) : displayedAnnouncements.length === 0 ? (
          <div className="empty-cell" style={{ padding: '20px' }}>
            Không có bài đăng nào trong mục này.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {displayedAnnouncements.map((item) => {
              const ytEmbed = getYoutubeEmbedUrl(item.video_url)
              const postId = Number(item.id)
              const isLiked = likedIds.includes(postId)
              const heartCount = Number(item.hearts_count) || 0
              const category = detectPostCategory(item)
              const images = parseBulletinImages(item.image_url)

              return (
                <article
                  key={item.id}
                  style={{
                    background: item.is_pinned ? '#f0fdfa' : '#ffffff',
                    border: item.is_pinned ? '1px solid #99f6e4' : '1px solid #e2e8f0',
                    borderRadius: '12px',
                    padding: '14px 16px',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '8px',
                      marginBottom: '6px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span
                        style={{
                          padding: '2px 8px',
                          borderRadius: '999px',
                          fontSize: '11.5px',
                          fontWeight: 700,
                          background: category === 'ACTIVITY' ? '#fef3c7' : '#e0f2fe',
                          color: category === 'ACTIVITY' ? '#b45309' : '#0369a1',
                        }}
                      >
                        {category === 'ACTIVITY' ? '🎉 Hoạt động' : '📢 Thông báo'}
                      </span>
                      <strong style={{ fontSize: '15.5px', color: '#0f172a' }}>
                        {item.is_pinned ? '📌 ' : ''}
                        {item.title}
                      </strong>
                    </div>
                    <span style={{ fontSize: '12.5px', color: '#64748b' }}>
                      {formatVNDate(item.created_at)}
                    </span>
                  </div>

                  <div style={{ color: '#334155', whiteSpace: 'pre-wrap', fontSize: '14px', lineHeight: 1.5 }}>
                    {item.content}
                  </div>

                  {images.length === 1 && (
                    <div style={{ marginTop: '12px' }}>
                      <img
                        src={images[0]}
                        alt={item.title}
                        onClick={() => setLightboxImage({ src: images[0], title: item.title })}
                        style={{
                          maxWidth: '100%',
                          maxHeight: '360px',
                          borderRadius: '10px',
                          objectFit: 'contain',
                          border: '1px solid #e2e8f0',
                          background: '#f8fafc',
                          cursor: 'zoom-in',
                        }}
                      />
                    </div>
                  )}

                  {images.length > 1 && (
                    <div
                      style={{
                        marginTop: '12px',
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                        gap: '10px',
                      }}
                    >
                      {images.map((src, idx) => (
                        <img
                          key={`bulletin-img-${item.id}-${idx}`}
                          src={src}
                          alt={`${item.title} - ảnh ${idx + 1}`}
                          onClick={() => setLightboxImage({ src, title: `${item.title} (${idx + 1}/${images.length})` })}
                          style={{
                            width: '100%',
                            height: '185px',
                            borderRadius: '10px',
                            objectFit: 'cover',
                            border: '1px solid #e2e8f0',
                            background: '#f8fafc',
                            cursor: 'zoom-in',
                            display: 'block',
                          }}
                        />
                      ))}
                    </div>
                  )}

                  {item.video_url && (
                    <div style={{ marginTop: '12px' }}>
                      {ytEmbed ? (
                        <div style={{ position: 'relative', paddingBottom: '56.25%', height: 0, borderRadius: '10px', overflow: 'hidden', border: '1px solid #e2e8f0' }}>
                          <iframe
                            src={ytEmbed}
                            title={item.title}
                            style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', border: 0 }}
                            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                            allowFullScreen
                          />
                        </div>
                      ) : (
                        <a
                          href={item.video_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{
                            display: 'inline-block',
                            padding: '8px 14px',
                            borderRadius: '8px',
                            background: '#e0f2fe',
                            color: '#0369a1',
                            fontWeight: 600,
                            fontSize: '13.5px',
                            textDecoration: 'none',
                          }}
                        >
                          🎬 Xem video hoạt động của lớp →
                        </a>
                      )}
                    </div>
                  )}

                  <div
                    style={{
                      marginTop: '12px',
                      paddingTop: '10px',
                      borderTop: '1px dashed #e2e8f0',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleHeart(item)}
                      disabled={pendingHeartIds.includes(postId)}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '6px 14px',
                        borderRadius: '999px',
                        border: isLiked ? '1px solid #fb7185' : '1px solid #cbd5e1',
                        background: isLiked ? '#ffe4e6' : '#ffffff',
                        color: isLiked ? '#be123c' : '#334155',
                        fontWeight: 700,
                        fontSize: '13.5px',
                        cursor: 'pointer',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <span>{isLiked ? '❤️' : '🤍'}</span>
                      <span>{isLiked ? 'Đã thả tim' : 'Thả tim'}</span>
                      {heartCount > 0 && (
                        <span
                          style={{
                            background: isLiked ? '#be123c' : '#e2e8f0',
                            color: isLiked ? '#ffffff' : '#334155',
                            borderRadius: '999px',
                            padding: '1px 8px',
                            fontSize: '12px',
                          }}
                        >
                          {heartCount}
                        </span>
                      )}
                    </button>

                    <span style={{ fontSize: '12.5px', color: '#64748b' }}>
                      {heartCount === 0
                        ? 'Hãy thả tim cổ vũ lớp nhé!'
                        : `${heartCount} lượt yêu thích`}
                    </span>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </div>

      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.85)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            zIndex: 9999,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: '900px',
              width: '100%',
              background: '#ffffff',
              borderRadius: '12px',
              padding: '12px',
              boxShadow: '0 20px 50px rgba(0,0,0,0.4)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', gap: '10px' }}>
              <strong style={{ fontSize: '14px', color: '#0f172a' }}>{lightboxImage.title}</strong>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                style={{
                  padding: '4px 10px',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  background: '#f8fafc',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                ✕ Đóng
              </button>
            </div>
            <img
              src={lightboxImage.src}
              alt={lightboxImage.title}
              style={{
                width: '100%',
                maxHeight: '78vh',
                objectFit: 'contain',
                borderRadius: '8px',
                display: 'block',
                background: '#0f172a',
              }}
            />
          </div>
        </div>
      )}
    </section>
  )
}