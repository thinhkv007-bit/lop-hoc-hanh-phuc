import { useEffect, useMemo, useRef, useState } from 'react'

function toLocalYMD(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function getWeekRange() {
  const now = new Date()
  const day = now.getDay()
  const diffToMonday = day === 0 ? 6 : day - 1
  const monday = new Date(now)
  monday.setDate(now.getDate() - diffToMonday)
  const sunday = new Date(monday)
  sunday.setDate(monday.getDate() + 6)
  return { start: toLocalYMD(monday), end: toLocalYMD(sunday) }
}

function getMonthRange() {
  const now = new Date()
  const firstDay = new Date(now.getFullYear(), now.getMonth(), 1)
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0)
  return { start: toLocalYMD(firstDay), end: toLocalYMD(lastDay) }
}

function formatVNDate(ymd) {
  if (!ymd) return ''
  const clean = String(ymd).slice(0, 10)
  const [y, m, d] = clean.split('-')
  return !y || !m || !d ? ymd : `${d}/${m}/${y}`
}

export default function ClassPresentationModal({
  isOpen,
  onClose,
  className = '',
  schoolYear = '2026-2027',
  groupCount = 4,
  students = [],
  scoreLogs = [],
  attendanceLogs = [],
}) {
  const containerRef = useRef(null)
  const [period, setPeriod] = useState('WEEK') // 'WEEK' | 'MONTH'
  const [slideIndex, setSlideIndex] = useState(0)
  const [isFullscreen, setIsFullscreen] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    setSlideIndex(0)
  }, [isOpen, period])

  useEffect(() => {
    function handleFsChange() {
      setIsFullscreen(Boolean(document.fullscreenElement))
    }
    document.addEventListener('fullscreenchange', handleFsChange)
    return () => document.removeEventListener('fullscreenchange', handleFsChange)
  }, [])

  useEffect(() => {
    if (!isOpen) return
    function handleKeyDown(e) {
      if (e.key === 'Escape' && !document.fullscreenElement) {
        onClose?.()
      } else if (e.key === 'ArrowRight') {
        setSlideIndex((prev) => (prev + 1) % 3)
      } else if (e.key === 'ArrowLeft') {
        setSlideIndex((prev) => (prev + 2) % 3)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  const summaryData = useMemo(() => {
    const range = period === 'WEEK' ? getWeekRange() : getMonthRange()
    const periodLogs = (scoreLogs || []).filter(
      (l) => l?.score_date && l.score_date >= range.start && l.score_date <= range.end
    )
    const periodAbsent = (attendanceLogs || []).filter(
      (a) =>
        (a?.status === 'P' || a?.status === 'K') &&
        a?.attendance_date &&
        a.attendance_date >= range.start &&
        a.attendance_date <= range.end
    )

    const studentRows = (students || [])
      .map((st) => {
        const logs = periodLogs.filter((l) => l.student_id === st.id)
        const plus = logs.filter((l) => l.total_points > 0).reduce((s, l) => s + l.total_points, 0)
        const minus = logs.filter((l) => l.total_points < 0).reduce((s, l) => s + l.total_points, 0)
        const att = periodAbsent.filter((a) => a.student_id === st.id)
        const pCount = att.filter((a) => a.status === 'P').length
        const kCount = att.filter((a) => a.status === 'K').length
        return {
          ...st,
          plus,
          minus,
          total: plus + minus,
          pCount,
          kCount,
        }
      })
      .sort((a, b) => b.total - a.total || a.kCount - b.kCount || a.full_name.localeCompare(b.full_name))

    const safeGroups = Math.max(1, Number(groupCount) || 4)
    const groupRows = Array.from({ length: safeGroups }, (_, i) => i + 1)
      .map((num) => {
        const members = studentRows.filter((s) => Number(s.group_number) === num)
        const plus = members.reduce((s, m) => s + m.plus, 0)
        const minus = members.reduce((s, m) => s + m.minus, 0)
        const pCount = members.reduce((s, m) => s + m.pCount, 0)
        const kCount = members.reduce((s, m) => s + m.kCount, 0)
        return {
          groupNumber: num,
          memberCount: members.length,
          plus,
          minus,
          total: plus + minus,
          pCount,
          kCount,
        }
      })
      .sort((a, b) => b.total - a.total || a.groupNumber - b.groupNumber)

    const totalP = periodAbsent.filter((a) => a.status === 'P').length
    const totalK = periodAbsent.filter((a) => a.status === 'K').length

    return {
      range,
      groupRows,
      topGroups: groupRows.slice(0, 3),
      topStudents: studentRows.slice(0, 5),
      totalLogsCount: periodLogs.length,
      totalP,
      totalK,
    }
  }, [period, groupCount, students, scoreLogs, attendanceLogs])

  async function handleToggleFullscreen() {
    try {
      if (!document.fullscreenElement && containerRef.current?.requestFullscreen) {
        await containerRef.current.requestFullscreen()
      } else if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen()
      }
    } catch {
      // Bỏ qua nếu trình duyệt chặn fullscreen
    }
  }

  if (!isOpen) return null

  const slideTitles = [
    '1. Chuyên cần & Nề nếp chung',
    '2. Vinh danh các Tổ',
    '3. Học sinh tiêu biểu',
  ]
  const periodText = period === 'WEEK' ? 'Tuần này' : 'Tháng này'
  const medals = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣']

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.88)',
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
      }}
    >
      <div
        ref={containerRef}
        style={{
          width: '100%',
          maxWidth: '1120px',
          aspectRatio: '16 / 9',
          maxHeight: '92vh',
          background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)',
          color: '#f8fafc',
          borderRadius: '16px',
          padding: '24px 28px',
          boxShadow: '0 24px 60px rgba(0, 0, 0, 0.5)',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          gap: '16px',
          border: '1px solid rgba(255, 255, 255, 0.12)',
        }}
      >
        {/* Thanh đầu slide */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            borderBottom: '1px solid rgba(255, 255, 255, 0.14)',
            paddingBottom: '12px',
          }}
        >
          <div>
            <div style={{ fontSize: '22px', fontWeight: 800, color: '#38bdf8' }}>
              🎬 TỔNG KẾT LỚP {className} ({schoolYear}) – {periodText.toUpperCase()}
            </div>
            <div style={{ fontSize: '14px', color: '#cbd5e1', marginTop: '2px' }}>
              Giai đoạn: <strong>{formatVNDate(summaryData.range.start)}</strong> – <strong>{formatVNDate(summaryData.range.end)}</strong>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setPeriod('WEEK')}
              style={{
                padding: '7px 14px',
                borderRadius: '8px',
                border: 'none',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '14px',
                background: period === 'WEEK' ? '#0284c7' : 'rgba(255,255,255,0.12)',
                color: '#ffffff',
              }}
            >
              Tuần này
            </button>
            <button
              type="button"
              onClick={() => setPeriod('MONTH')}
              style={{
                padding: '7px 14px',
                borderRadius: '8px',
                border: 'none',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '14px',
                background: period === 'MONTH' ? '#0284c7' : 'rgba(255,255,255,0.12)',
                color: '#ffffff',
              }}
            >
              Tháng này
            </button>
            <button
              type="button"
              onClick={handleToggleFullscreen}
              style={{
                padding: '7px 14px',
                borderRadius: '8px',
                border: '1px solid rgba(255,255,255,0.25)',
                background: 'rgba(255,255,255,0.08)',
                color: '#ffffff',
                cursor: 'pointer',
                fontWeight: 600,
                fontSize: '14px',
              }}
            >
              {isFullscreen ? '🗗 Thoát toàn màn hình' : '⛶ Toàn màn hình'}
            </button>
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: '7px 14px',
                borderRadius: '8px',
                border: 'none',
                background: '#dc2626',
                color: '#ffffff',
                cursor: 'pointer',
                fontWeight: 700,
                fontSize: '14px',
              }}
            >
              ✕ Đóng
            </button>
          </div>
        </div>

        {/* Nội dung chính từng slide */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center', overflowY: 'auto' }}>
          {slideIndex === 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '18px' }}>
              <div style={{ background: 'rgba(255,255,255,0.06)', borderRadius: '14px', padding: '20px', border: '1px solid rgba(255,255,255,0.12)' }}>
                <div style={{ fontSize: '15px', color: '#94a3b8' }}>Sĩ số toàn lớp</div>
                <div style={{ fontSize: '36px', fontWeight: 800, color: '#38bdf8', marginTop: '6px' }}>
                  {students.length} HS
                </div>
                <div style={{ fontSize: '14px', color: '#cbd5e1', marginTop: '6px' }}>Sinh hoạt theo {groupCount} tổ</div>
              </div>

              <div style={{ background: 'rgba(255,255,255,0.06)', borderRadius: '14px', padding: '20px', border: '1px solid rgba(255,255,255,0.12)' }}>
                <div style={{ fontSize: '15px', color: '#94a3b8' }}>Lượt ghi nhận thi đua ({periodText})</div>
                <div style={{ fontSize: '36px', fontWeight: 800, color: '#4ade80', marginTop: '6px' }}>
                  {summaryData.totalLogsCount} lượt
                </div>
                <div style={{ fontSize: '14px', color: '#cbd5e1', marginTop: '6px' }}>Cộng &amp; trừ điểm nề nếp</div>
              </div>

              <div style={{ background: 'rgba(255,255,255,0.06)', borderRadius: '14px', padding: '20px', border: '1px solid rgba(255,255,255,0.12)' }}>
                <div style={{ fontSize: '15px', color: '#94a3b8' }}>Vắng có phép (P)</div>
                <div style={{ fontSize: '36px', fontWeight: 800, color: '#7dd3fc', marginTop: '6px' }}>
                  {summaryData.totalP} lượt
                </div>
                <div style={{ fontSize: '14px', color: '#cbd5e1', marginTop: '6px' }}>Có lý do / đơn phép hợp lệ</div>
              </div>

              <div style={{ background: 'rgba(255,255,255,0.06)', borderRadius: '14px', padding: '20px', border: '1px solid rgba(255,255,255,0.12)' }}>
                <div style={{ fontSize: '15px', color: '#94a3b8' }}>Vắng không phép (K)</div>
                <div style={{ fontSize: '36px', fontWeight: 800, color: summaryData.totalK === 0 ? '#4ade80' : '#f87171', marginTop: '6px' }}>
                  {summaryData.totalK} lượt
                </div>
                <div style={{ fontSize: '14px', color: '#cbd5e1', marginTop: '6px' }}>
                  {summaryData.totalK === 0 ? 'Chuyên cần rất tốt!' : 'Cần nhắc nhở kịp thời'}
                </div>
              </div>
            </div>
          )}

          {slideIndex === 1 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px' }}>
              {summaryData.groupRows.map((g, idx) => (
                <div
                  key={g.groupNumber}
                  style={{
                    background: idx === 0 ? 'rgba(250, 204, 21, 0.14)' : 'rgba(255, 255, 255, 0.06)',
                    border: idx === 0 ? '2px solid #facc15' : '1px solid rgba(255, 255, 255, 0.12)',
                    borderRadius: '14px',
                    padding: '18px 20px',
                  }}
                >
                  <div style={{ fontSize: '20px', fontWeight: 800, color: idx === 0 ? '#fde047' : '#f8fafc' }}>
                    {medals[idx] || `#${idx + 1}`} Tổ {g.groupNumber}
                  </div>
                  <div
                    style={{
                      fontSize: '32px',
                      fontWeight: 800,
                      color: g.total >= 0 ? '#4ade80' : '#f87171',
                      margin: '8px 0',
                    }}
                  >
                    {g.total > 0 ? `+${g.total}` : g.total} điểm
                  </div>
                  <div style={{ fontSize: '14px', color: '#cbd5e1' }}>
                    Cộng: +{g.plus} · Trừ: {g.minus} · Vắng P:{g.pCount} / K:{g.kCount}
                  </div>
                </div>
              ))}
            </div>
          )}

          {slideIndex === 2 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {summaryData.topStudents.length === 0 ? (
                <div style={{ textAlign: 'center', fontSize: '18px', color: '#cbd5e1', padding: '24px' }}>
                  Chưa có dữ liệu điểm trong {periodText.toLowerCase()}.
                </div>
              ) : (
                summaryData.topStudents.map((st, idx) => (
                  <div
                    key={st.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      background: idx === 0 ? 'rgba(74, 222, 128, 0.14)' : 'rgba(255, 255, 255, 0.06)',
                      border: idx === 0 ? '1px solid #4ade80' : '1px solid rgba(255, 255, 255, 0.12)',
                      borderRadius: '12px',
                      padding: '12px 18px',
                    }}
                  >
                    <div style={{ fontSize: '18px' }}>
                      <strong style={{ marginRight: '10px' }}>{medals[idx] || `#${idx + 1}`}</strong>
                      <strong>{st.full_name}</strong>
                      <span style={{ fontSize: '14px', color: '#94a3b8', marginLeft: '10px' }}>(Tổ {st.group_number})</span>
                    </div>
                    <div style={{ fontSize: '20px', fontWeight: 800, color: st.total >= 0 ? '#4ade80' : '#f87171' }}>
                      {st.total > 0 ? `+${st.total}` : st.total} điểm
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Thanh điều hướng chuyển slide ở đáy */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            borderTop: '1px solid rgba(255, 255, 255, 0.14)',
            paddingTop: '12px',
          }}
        >
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {slideTitles.map((label, idx) => (
              <button
                key={label}
                type="button"
                onClick={() => setSlideIndex(idx)}
                style={{
                  padding: '6px 12px',
                  borderRadius: '8px',
                  border: 'none',
                  cursor: 'pointer',
                  fontWeight: 700,
                  fontSize: '13px',
                  background: slideIndex === idx ? '#38bdf8' : 'rgba(255,255,255,0.1)',
                  color: slideIndex === idx ? '#0f172a' : '#e2e8f0',
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              onClick={() => setSlideIndex((prev) => (prev + 2) % 3)}
              style={{
                padding: '7px 14px',
                borderRadius: '8px',
                border: '1px solid rgba(255,255,255,0.2)',
                background: 'rgba(255,255,255,0.08)',
                color: '#ffffff',
                cursor: 'pointer',
                fontWeight: 600,
              }}
            >
              ← Trước
            </button>
            <button
              type="button"
              onClick={() => setSlideIndex((prev) => (prev + 1) % 3)}
              style={{
                padding: '7px 14px',
                borderRadius: '8px',
                border: 'none',
                background: '#0284c7',
                color: '#ffffff',
                cursor: 'pointer',
                fontWeight: 700,
              }}
            >
              Tiếp theo →
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}