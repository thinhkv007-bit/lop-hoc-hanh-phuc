import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from './supabaseClient'

function formatVNDate(ymd) {
  if (!ymd) return ''
  const clean = String(ymd).slice(0, 10)
  const [y, m, d] = clean.split('-')
  return !y || !m || !d ? ymd : `${d}/${m}/${y}`
}

function toLocalYMD(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function getLogPoints(log) {
  if (log?.total_points !== undefined && log?.total_points !== null) {
    return Number(log.total_points) || 0
  }
  return (Number(log?.quantity) || 1) * (Number(log?.points_per_unit) || 0)
}

function getGraderLabel(log, userNameMap = {}) {
  const directName =
    log?.grader_name ||
    log?.graded_by_name ||
    log?.created_by_name ||
    log?.recorder_name ||
    log?.teacher_name ||
    log?.leader_name ||
    ''
  if (String(directName).trim()) {
    return String(directName).trim()
  }

  const uid = log?.graded_by || log?.created_by || log?.user_id || ''
  if (uid && userNameMap[String(uid)]) {
    return userNameMap[String(uid)]
  }

  if (log?.graded_by_role === 'ADMIN' || log?.role === 'ADMIN') {
    return 'Giáo viên chủ nhiệm'
  }
  if (log?.graded_by_role === 'GROUP_LEADER' || log?.role === 'GROUP_LEADER') {
    return 'Ban cán sự'
  }

  return 'Ban cán sự / GVCN'
}

function getWeekBucket(ymd) {
  const clean = String(ymd || '').slice(0, 10)
  const [y, m, d] = clean.split('-').map(Number)
  if (!y || !m || !d) {
    return { key: clean || 'unknown', label: clean || '—', sortKey: clean || '' }
  }
  const dt = new Date(y, m - 1, d)
  const dayOfWeek = dt.getDay()
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek
  const monday = new Date(y, m - 1, d + diffToMonday)
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6)

  const mStr = `${String(monday.getDate()).padStart(2, '0')}/${String(monday.getMonth() + 1).padStart(2, '0')}`
  const sStr = `${String(sunday.getDate()).padStart(2, '0')}/${String(sunday.getMonth() + 1).padStart(2, '0')}`
  const sortKey = toLocalYMD(monday)

  return {
    key: `W_${sortKey}`,
    label: `${mStr}–${sStr}`,
    fullLabel: `Tuần ${mStr} đến ${sStr}/${sunday.getFullYear()}`,
    sortKey,
  }
}

function getMonthBucket(ymd) {
  const clean = String(ymd || '').slice(0, 10)
  const [y, m] = clean.split('-')
  if (!y || !m) {
    return { key: clean || 'unknown', label: clean || '—', fullLabel: clean || '—', sortKey: clean || '' }
  }
  const mNum = Number(m)
  return {
    key: `M_${y}_${m}`,
    label: `T${mNum}/${y.slice(-2)}`,
    fullLabel: `Tháng ${mNum}/${y}`,
    sortKey: `${y}-${m}-01`,
  }
}

function PersonalProgressChart({ scoreLogs }) {
  const [periodMode, setPeriodMode] = useState('week')
  const [weekRangeMode, setWeekRangeMode] = useState('recent8')
  const [activeBucketKey, setActiveBucketKey] = useState('')
  const scrollBoxRef = useRef(null)

  const buckets = useMemo(() => {
    const map = new Map()
    for (const log of scoreLogs) {
      const ymd = String(log?.score_date || '').slice(0, 10)
      if (!ymd) continue
      const b = periodMode === 'month' ? getMonthBucket(ymd) : getWeekBucket(ymd)
      if (!map.has(b.key)) {
        map.set(b.key, {
          key: b.key,
          label: b.label,
          fullLabel: b.fullLabel,
          sortKey: b.sortKey,
          plus: 0,
          minus: 0,
          total: 0,
          count: 0,
        })
      }
      const item = map.get(b.key)
      const pts = getLogPoints(log)
      if (pts > 0) item.plus += pts
      else if (pts < 0) item.minus += pts
      item.total += pts
      item.count += 1
    }

    const sorted = Array.from(map.values()).sort((a, b) => a.sortKey.localeCompare(b.sortKey))
    return sorted.map((item, idx) => {
      const prevTotal = idx > 0 ? sorted[idx - 1].total : null
      const delta = prevTotal !== null ? item.total - prevTotal : null
      const avgPerLog = item.count > 0 ? (item.total / item.count).toFixed(1) : '0.0'
      return { ...item, prevTotal, delta, avgPerLog }
    })
  }, [scoreLogs, periodMode])

  const visibleBuckets = useMemo(() => {
    if (periodMode === 'week' && weekRangeMode === 'recent8') {
      return buckets.slice(-8)
    }
    return buckets
  }, [buckets, periodMode, weekRangeMode])

  const selectedBucket = useMemo(() => {
    if (visibleBuckets.length === 0) return null
    if (activeBucketKey) {
      const found = buckets.find((b) => b.key === activeBucketKey)
      if (found) return found
    }
    return visibleBuckets[visibleBuckets.length - 1]
  }, [buckets, visibleBuckets, activeBucketKey])

  const isWeekAll = periodMode === 'week' && weekRangeMode === 'all'
  const svgWidth = isWeekAll
    ? Math.max(680, visibleBuckets.length * 88 + 70)
    : Math.max(460, visibleBuckets.length * 88 + 70)
  const svgHeight = 220
  const padLeft = 44
  const padRight = 24
  const padTop = 26
  const padBottom = 38
  const plotW = svgWidth - padLeft - padRight
  const plotH = svgHeight - padTop - padBottom

  const rawValues = visibleBuckets.map((b) => b.total)
  const maxVal = Math.max(10, ...rawValues, 0)
  const minVal = Math.min(0, ...rawValues)
  const span = Math.max(10, maxVal - minVal)

  function yForValue(val) {
    return padTop + ((maxVal - val) / span) * plotH
  }

  const zeroY = yForValue(0)
  const slotW = visibleBuckets.length > 0 ? plotW / visibleBuckets.length : plotW
  const barW = Math.min(36, Math.max(18, slotW * 0.46))

  const linePoints = visibleBuckets
    .map((b, idx) => {
      const cx = padLeft + idx * slotW + slotW / 2
      const cy = yForValue(b.total)
      return `${cx},${cy}`
    })
    .join(' ')

  useEffect(() => {
    if (isWeekAll && scrollBoxRef.current) {
      scrollBoxRef.current.scrollLeft = scrollBoxRef.current.scrollWidth
    }
  }, [isWeekAll, visibleBuckets.length])

  const unitWord = periodMode === 'week' ? 'tuần' : 'tháng'

  return (
    <div className="panel" style={{ marginBottom: '18px', borderLeft: '4px solid #7c3aed' }}>
      <div className="sub-nav" style={{ marginBottom: '10px', flexWrap: 'wrap', gap: '10px' }}>
        <div>
          <h3 style={{ margin: 0, color: '#5b21b6' }}>
            📈 Biểu đồ tiến bộ rèn luyện cá nhân ({periodMode === 'week' ? 'Theo tuần' : 'Theo tháng'})
          </h3>
          <p className="subtitle" style={{ margin: '4px 0 0' }}>
            Bấm vào cột để xem chi tiết từng {unitWord}
            {periodMode === 'week' && buckets.length > 8 && weekRangeMode === 'recent8'
              ? ` · Đang hiển thị 8/${buckets.length} tuần gần nhất`
              : ''}
          </p>
        </div>

        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
          {periodMode === 'week' && buckets.length > 8 && (
            <>
              <button
                type="button"
                onClick={() => {
                  setWeekRangeMode('recent8')
                  setActiveBucketKey('')
                }}
                style={{
                  padding: '6px 10px',
                  borderRadius: '8px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  border: weekRangeMode === 'recent8' ? '1px solid #5b21b6' : '1px solid #cbd5e1',
                  background: weekRangeMode === 'recent8' ? '#ede9fe' : '#ffffff',
                  color: weekRangeMode === 'recent8' ? '#5b21b6' : '#334155',
                }}
              >
                8 tuần gần nhất
              </button>
              <button
                type="button"
                onClick={() => {
                  setWeekRangeMode('all')
                  setActiveBucketKey('')
                }}
                style={{
                  padding: '6px 10px',
                  borderRadius: '8px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  border: weekRangeMode === 'all' ? '1px solid #5b21b6' : '1px solid #cbd5e1',
                  background: weekRangeMode === 'all' ? '#ede9fe' : '#ffffff',
                  color: weekRangeMode === 'all' ? '#5b21b6' : '#334155',
                }}
              >
                Cả kỳ
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              setPeriodMode('week')
              setActiveBucketKey('')
            }}
            style={{
              padding: '6px 12px',
              borderRadius: '8px',
              fontSize: '12.5px',
              fontWeight: 700,
              cursor: 'pointer',
              border: periodMode === 'week' ? '1px solid #7c3aed' : '1px solid #cbd5e1',
              background: periodMode === 'week' ? '#7c3aed' : '#ffffff',
              color: periodMode === 'week' ? '#ffffff' : '#334155',
            }}
          >
            Theo tuần
          </button>
          <button
            type="button"
            onClick={() => {
              setPeriodMode('month')
              setActiveBucketKey('')
            }}
            style={{
              padding: '6px 12px',
              borderRadius: '8px',
              fontSize: '12.5px',
              fontWeight: 700,
              cursor: 'pointer',
              border: periodMode === 'month' ? '1px solid #7c3aed' : '1px solid #cbd5e1',
              background: periodMode === 'month' ? '#7c3aed' : '#ffffff',
              color: periodMode === 'month' ? '#ffffff' : '#334155',
            }}
          >
            Theo tháng
          </button>
        </div>
      </div>

      {visibleBuckets.length === 0 ? (
        <div style={{ fontSize: '13.5px', color: '#64748b', padding: '8px 0' }}>
          Chưa có dữ liệu điểm rèn luyện để vẽ biểu đồ.
        </div>
      ) : (
        <>
          <div ref={scrollBoxRef} style={{ overflowX: 'auto', paddingBottom: '4px' }}>
            <svg
              width={svgWidth}
              height={svgHeight}
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              style={{
                display: 'block',
                height: 'auto',
                ...(isWeekAll ? { minWidth: `${svgWidth}px` } : { maxWidth: '100%' }),
              }}
            >
              <line
                x1={padLeft}
                y1={zeroY}
                x2={svgWidth - padRight}
                y2={zeroY}
                stroke="#94a3b8"
                strokeDasharray="4 3"
                strokeWidth="1.2"
              />
              <text x={padLeft - 8} y={zeroY + 4} textAnchor="end" fontSize="11" fill="#64748b" fontWeight="600">
                0đ
              </text>

              <line
                x1={padLeft}
                y1={padTop}
                x2={svgWidth - padRight}
                y2={padTop}
                stroke="#e2e8f0"
                strokeWidth="1"
              />
              <text x={padLeft - 8} y={padTop + 4} textAnchor="end" fontSize="11" fill="#64748b" fontWeight="600">
                {maxVal > 0 ? `+${maxVal}` : maxVal}
              </text>

              {visibleBuckets.map((b, idx) => {
                const cx = padLeft + idx * slotW + slotW / 2
                const cy = yForValue(b.total)
                const isPositive = b.total >= 0
                const barTop = isPositive ? cy : zeroY
                const barHeight = Math.max(3, Math.abs(zeroY - cy))
                const isSelected = selectedBucket?.key === b.key

                let fillColor = '#0284c7'
                if (!isPositive) fillColor = '#dc2626'
                else if (b.delta !== null && b.delta > 0) fillColor = '#16a34a'
                else if (b.delta !== null && b.delta < 0) fillColor = '#d97706'

                return (
                  <g
                    key={b.key}
                    onClick={() => setActiveBucketKey(b.key)}
                    onMouseEnter={() => setActiveBucketKey(b.key)}
                    style={{ cursor: 'pointer' }}
                  >
                    {isSelected && (
                      <rect
                        x={cx - slotW / 2 + 2}
                        y={padTop - 10}
                        width={Math.max(20, slotW - 4)}
                        height={plotH + 14}
                        rx="8"
                        fill="#ede9fe"
                        stroke="#7c3aed"
                        strokeWidth="1.2"
                      />
                    )}
                    <rect
                      x={cx - barW / 2}
                      y={barTop}
                      width={barW}
                      height={barHeight}
                      rx="5"
                      fill={fillColor}
                      stroke={isSelected ? '#4c1d95' : 'none'}
                      strokeWidth={isSelected ? '1.5' : '0'}
                      opacity={isSelected ? 1 : 0.85}
                    />
                    <text
                      x={cx}
                      y={isPositive ? cy - 7 : cy + 14}
                      textAnchor="middle"
                      fontSize="11.5"
                      fontWeight="700"
                      fill={isPositive ? '#0f172a' : '#b91c1c'}
                    >
                      {b.total > 0 ? `+${b.total}` : b.total}
                    </text>
                    <text
                      x={cx}
                      y={svgHeight - 12}
                      textAnchor="middle"
                      fontSize="11"
                      fontWeight={isSelected ? '700' : '600'}
                      fill={isSelected ? '#5b21b6' : '#475569'}
                    >
                      {b.label}
                    </text>
                  </g>
                )
              })}

              {visibleBuckets.length > 1 && (
                <polyline
                  fill="none"
                  stroke="#7c3aed"
                  strokeWidth="2.2"
                  points={linePoints}
                />
              )}
              {visibleBuckets.map((b, idx) => {
                const cx = padLeft + idx * slotW + slotW / 2
                const cy = yForValue(b.total)
                const isSelected = selectedBucket?.key === b.key
                return (
                  <circle
                    key={`dot-${b.key}`}
                    cx={cx}
                    cy={cy}
                    r={isSelected ? 5.5 : 4}
                    fill="#ffffff"
                    stroke="#7c3aed"
                    strokeWidth="2.2"
                    pointerEvents="none"
                  />
                )
              })}
            </svg>
          </div>

          {selectedBucket && (
            <div
              style={{
                marginTop: '8px',
                padding: '10px 12px',
                borderRadius: '8px',
                background: '#f5f3ff',
                border: '1px solid #c4b5fd',
                fontSize: '13px',
                display: 'flex',
                flexWrap: 'wrap',
                gap: '12px',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div>
                <strong>{selectedBucket.fullLabel}:</strong>{' '}
                <strong style={{ color: selectedBucket.total >= 0 ? '#15803d' : '#b91c1c' }}>
                  {selectedBucket.total > 0 ? `+${selectedBucket.total}` : selectedBucket.total}đ
                </strong>{' '}
                (Cộng +{selectedBucket.plus} · Trừ {selectedBucket.minus} · {selectedBucket.count} lượt · TB{' '}
                {Number(selectedBucket.avgPerLog) > 0 ? `+${selectedBucket.avgPerLog}` : selectedBucket.avgPerLog}đ/lượt)
              </div>
              {selectedBucket.delta !== null ? (
                <div
                  style={{
                    fontWeight: 700,
                    color: selectedBucket.delta >= 0 ? '#15803d' : '#b91c1c',
                  }}
                >
                  {selectedBucket.delta > 0
                    ? `▲ Tăng +${selectedBucket.delta}đ so với ${unitWord} trước`
                    : selectedBucket.delta < 0
                    ? `▼ Giảm ${selectedBucket.delta}đ so với ${unitWord} trước`
                    : `— Bằng điểm ${unitWord} trước`}
                </div>
              ) : (
                <div style={{ color: '#5b21b6', fontWeight: 600 }}>
                  {periodMode === 'week' ? 'Tuần đầu tiên' : 'Tháng đầu tiên'}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}


export default function MemberDashboard({
  memberData,
  classInfo,
  onBack,
  onRefresh,
  isRefreshing = false,
}) {
  const initialClass = memberData?.classInfo || classInfo || {}
  const initialStudent = memberData?.student || null
  const initialCode = String(
    memberData?.classCode || initialClass?.class_code || ''
  )
    .trim()
    .toUpperCase()
  const initialPassword = String(memberData?.password || '').trim()

  const [students, setStudents] = useState(initialStudent ? [initialStudent] : [])
  const [selectedStudentId, setSelectedStudentId] = useState(
    initialStudent?.id ? String(initialStudent.id) : ''
  )
  const [passwordInput, setPasswordInput] = useState(initialPassword)
  const [isUnlocked, setIsUnlocked] = useState(Boolean(initialStudent && initialCode))
  const [loadingList, setLoadingList] = useState(false)
  const [isVerifying, setIsVerifying] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const [scoreLogs, setScoreLogs] = useState(memberData?.logs || [])
  const [attendanceLogs, setAttendanceLogs] = useState([])
  const [criteriaMap, setCriteriaMap] = useState({})
  const [userNameMap, setUserNameMap] = useState({})
  const [feedbacks, setFeedbacks] = useState([])
  const [leaveRequests, setLeaveRequests] = useState([])

  const [editingLeaveId, setEditingLeaveId] = useState(null)
  const [editLeaveDate, setEditLeaveDate] = useState('')
  const [editSessionCount, setEditSessionCount] = useState(1)
  const [editSchoolName, setEditSchoolName] = useState('')
  const [editClassName, setEditClassName] = useState('')
  const [editParentName, setEditParentName] = useState('')
  const [editStudentName, setEditStudentName] = useState('')
  const [editLeaveReason, setEditLeaveReason] = useState('')
  const [editPlaceName, setEditPlaceName] = useState('')
  const [editSignName, setEditSignName] = useState('')
  const [isUpdatingLeave, setIsUpdatingLeave] = useState(false)
  const [deletingLeaveId, setDeletingLeaveId] = useState(null)

  const [selectedScoreDate, setSelectedScoreDate] = useState('')
  const [hasUserPickedDate, setHasUserPickedDate] = useState(false)

  const nowDate = new Date()
  const [showLeaveForm, setShowLeaveForm] = useState(false)
  const [sessionCount, setSessionCount] = useState(1)
  const [schoolNameInput, setSchoolNameInput] = useState('')
  const [classNameInput, setClassNameInput] = useState('')
  const [parentNameInput, setParentNameInput] = useState('')
  const [studentNameInput, setStudentNameInput] = useState(initialStudent?.full_name || '')
  const [leaveReason, setLeaveReason] = useState('')
  const [placeNameInput, setPlaceNameInput] = useState('')
  const [signNameInput, setSignNameInput] = useState('')
  const [signDay, setSignDay] = useState(String(nowDate.getDate()))
  const [signMonth, setSignMonth] = useState(String(nowDate.getMonth() + 1))
  const [signYear, setSignYear] = useState(String(nowDate.getFullYear()))
  const [isSubmittingLeave, setIsSubmittingLeave] = useState(false)

  const [senderRole, setSenderRole] = useState('Phụ huynh')
  const [feedbackText, setFeedbackText] = useState('')
  const [isSendingFeedback, setIsSendingFeedback] = useState(false)
  const [statusBanner, setStatusBanner] = useState('')

  const [showChangePwdBox, setShowChangePwdBox] = useState(false)
  const [newMemberPwd, setNewMemberPwd] = useState('')
  const [confirmMemberPwd, setConfirmMemberPwd] = useState('')
  const [isChangingPwd, setIsChangingPwd] = useState(false)

  useEffect(() => {
    if (memberData?.logs) {
      setScoreLogs(memberData.logs)
    }
    if (memberData?.student) {
      setStudents([memberData.student])
      setSelectedStudentId(String(memberData.student.id))
      setStudentNameInput((prev) => prev || memberData.student.full_name || '')
      setIsUnlocked(true)
    }
    if (memberData?.password) {
      setPasswordInput(memberData.password)
    }
  }, [memberData])

  useEffect(() => {
    let active = true
    async function initPortal() {
      if (!initialCode) {
        if (active) {
          setLoadingList(false)
          setErrorMsg('Không tìm thấy mã lớp. Hãy nhập Mã lớp ở trang chủ hoặc bấm "← Về trang chọn cổng".')
        }
        return
      }

      setLoadingList(true)
      setErrorMsg('')
      try {
        const { data: listData, error: listErr } = await supabase.rpc('get_class_students_by_code_public', {
          p_class_code: initialCode,
        })
        if (!listErr && Array.isArray(listData) && listData.length > 0 && active) {
          setStudents(listData)
          if (!selectedStudentId) {
            setSelectedStudentId(String(listData[0].id))
          }
        }

        if (initialStudent?.id && initialPassword) {
          await loadMemberPrivateData(initialStudent.id, initialPassword, active)
        }
      } catch (err) {
        if (active) setErrorMsg('Lỗi tải dữ liệu: ' + (err.message || 'Vui lòng thử lại.'))
      } finally {
        if (active) setLoadingList(false)
      }
    }
    initPortal()
    return () => {
      active = false
    }
  }, [initialCode, initialStudent?.id])

  const selectedStudent =
    initialStudent || students.find((s) => String(s.id) === String(selectedStudentId)) || null

  useEffect(() => {
    if (selectedStudent?.full_name && !studentNameInput) {
      setStudentNameInput(selectedStudent.full_name)
    }
  }, [selectedStudent?.full_name, studentNameInput])

  const scoredDatesDesc = useMemo(() => {
    const dateSet = new Set()
    for (const log of scoreLogs) {
      const d = String(log?.score_date || '').slice(0, 10)
      if (d) dateSet.add(d)
    }
    return Array.from(dateSet).sort((a, b) => b.localeCompare(a))
  }, [scoreLogs])

  const latestScoredDate = scoredDatesDesc[0] || ''

  useEffect(() => {
    if (!hasUserPickedDate) {
      if (latestScoredDate && selectedScoreDate !== latestScoredDate) {
        setSelectedScoreDate(latestScoredDate)
      } else if (!latestScoredDate && !selectedScoreDate) {
        setSelectedScoreDate(toLocalYMD())
      }
    }
  }, [latestScoredDate, hasUserPickedDate, selectedScoreDate])

  async function loadMemberPrivateData(studentId, pwd, active = true) {
    const { data, error } = await supabase.rpc('get_member_score_report_by_code', {
      p_class_code: initialCode,
      p_student_id: Number(studentId),
      p_password: pwd,
    })
    if (error) throw error
    if (!data?.ok) throw new Error(data?.error || 'Mật khẩu chưa đúng.')

    if (!active) return
    if (data.logs) setScoreLogs(data.logs)
    if (data.attendance_logs) setAttendanceLogs(data.attendance_logs)
    if (data.feedbacks) setFeedbacks(data.feedbacks)

    if (data.criteria) {
      const cMap = {}
      for (const c of data.criteria) {
        cMap[c.id] = c.criterion_name
      }
      setCriteriaMap(cMap)
    }

    const uMap = {}
    const possibleLists = [data.profiles, data.leaders, data.graders, data.users]
    for (const list of possibleLists) {
      if (Array.isArray(list)) {
        for (const item of list) {
          const idKey = item?.id || item?.user_id
          const nameVal = item?.full_name || item?.name || item?.email
          if (idKey && nameVal) {
            uMap[String(idKey)] = String(nameVal)
          }
        }
      }
    }
    if (Object.keys(uMap).length > 0) {
      setUserNameMap((prev) => ({ ...prev, ...uMap }))
    }

    const { data: leaveRes, error: leaveErr } = await supabase.rpc('get_student_leave_requests_member', {
      p_class_code: initialCode,
      p_student_id: Number(studentId),
      p_password: pwd,
    })
    if (!leaveErr && leaveRes?.ok && active) {
      setLeaveRequests(leaveRes.requests || [])
    }
  }

  async function handleUnlock(e) {
    e.preventDefault()
    if (!selectedStudentId || !passwordInput.trim()) return
    setIsVerifying(true)
    setErrorMsg('')
    setStatusBanner('')
    try {
      await loadMemberPrivateData(selectedStudentId, passwordInput.trim(), true)
      setHasUserPickedDate(false)
      setIsUnlocked(true)
      setShowChangePwdBox(false)
      setNewMemberPwd('')
      setConfirmMemberPwd('')
    } catch (err) {
      setErrorMsg(err.message || 'Không mở khóa được thông tin.')
    } finally {
      setIsVerifying(false)
    }
  }

  function buildCompiledLeaveReason({ schName, clsName, pName, sName, reason, place, sSign, dNum, mNum, yNum }) {
    const parts = []
    if (String(schName || '').trim()) parts.push(`Trường: ${String(schName).trim()}`)
    const finalClass = String(clsName || '').trim()
    if (finalClass) parts.push(`Lớp: ${finalClass}`)
    if (String(pName || '').trim()) parts.push(`Người làm đơn: ${String(pName).trim()}`)
    const finalStudent = String(sName || selectedStudent?.full_name || '').trim()
    if (finalStudent) {
      parts.push(`Phụ huynh em: ${finalStudent}${finalClass ? `, lớp ${finalClass}` : ''}`)
    }
    parts.push(`Lý do: ${String(reason || '').trim()}`)
    const dateLine = `ngày ${dNum || '..'} tháng ${mNum || '..'} năm ${yNum || '....'}`
    if (String(place || '').trim()) {
      parts.push(`Nơi làm đơn: ${String(place).trim()} · ${dateLine}`)
    } else {
      parts.push(`Ngày làm đơn: ${dateLine}`)
    }
    if (String(sSign || '').trim()) {
      parts.push(`Ký tên: ${String(sSign).trim()}`)
    }
    return parts.join('\n')
  }

  async function handleSubmitLeaveRequest(e) {
    e.preventDefault()
    if (!selectedStudentId || !leaveReason.trim()) return
    setIsSubmittingLeave(true)
    setStatusBanner('')
    setErrorMsg('')

    const todayYMD = toLocalYMD()
    const sessionText = `${Number(sessionCount) || 1} buổi`
    const compiledReason = buildCompiledLeaveReason({
      schName: schoolNameInput,
      clsName: classNameInput,
      pName: parentNameInput,
      sName: studentNameInput || selectedStudent?.full_name,
      reason: leaveReason,
      place: placeNameInput,
      sSign: signNameInput || parentNameInput,
      dNum: signDay,
      mNum: signMonth,
      yNum: signYear,
    })

    try {
      const { data, error } = await supabase.rpc('submit_leave_request_member', {
        p_class_code: initialCode,
        p_student_id: Number(selectedStudentId),
        p_password: passwordInput.trim(),
        p_leave_date: todayYMD,
        p_session_label: sessionText,
        p_reason: compiledReason,
      })
      if (error) throw error
      if (!data?.ok) {
        setErrorMsg(data?.error || 'Không gửi được đơn xin phép.')
        return
      }
      if (data.request) {
        setLeaveRequests((prev) => [data.request, ...prev])
      }
      setLeaveReason('')
      setParentNameInput('')
      setPlaceNameInput('')
      setSignNameInput('')
      setSessionCount(1)
      setShowLeaveForm(false)
      setStatusBanner(`Đã gửi đơn xin nghỉ (${formatVNDate(todayYMD)} · ${sessionText}) chờ GVCN duyệt!`)
    } catch (err) {
      setErrorMsg('Lỗi gửi đơn xin phép: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSubmittingLeave(false)
    }
  }

  function handleStartEditLeave(lr) {
    const parsed = extractFormFieldsFromStoredLeave(lr, selectedStudent?.full_name || '')
    setEditingLeaveId(lr.id)
    setEditLeaveDate(String(lr.leave_date || '').slice(0, 10) || toLocalYMD())
    setEditSessionCount(parseSessionCount(lr.session_label))
    setEditSchoolName(parsed.schoolName)
    setEditClassName(parsed.className)
    setEditParentName(parsed.parentName)
    setEditStudentName(parsed.studentName)
    setEditLeaveReason(parsed.reasonText)
    setEditPlaceName(parsed.placeName)
    setEditSignName(parsed.signName)
    setErrorMsg('')
    setStatusBanner('')
  }

  function handleCancelEditLeave() {
    setEditingLeaveId(null)
    setEditLeaveDate('')
    setEditSessionCount(1)
    setEditSchoolName('')
    setEditClassName('')
    setEditParentName('')
    setEditStudentName('')
    setEditLeaveReason('')
    setEditPlaceName('')
    setEditSignName('')
  }

  async function handleSaveEditLeave(e, lr) {
    e.preventDefault()
    if (!selectedStudentId || !editLeaveReason.trim()) return
    setIsUpdatingLeave(true)
    setErrorMsg('')
    setStatusBanner('')

    const targetDate = editLeaveDate || String(lr.leave_date || '').slice(0, 10) || toLocalYMD()
    const sessionText = `${Number(editSessionCount) || 1} buổi`
    const compiledReason = buildCompiledLeaveReason({
      schName: editSchoolName,
      clsName: editClassName,
      pName: editParentName,
      sName: editStudentName || selectedStudent?.full_name,
      reason: editLeaveReason,
      place: editPlaceName,
      sSign: editSignName || editParentName,
      dNum: signDay,
      mNum: signMonth,
      yNum: signYear,
    })

    try {
      const { data, error } = await supabase.rpc('update_leave_request_member', {
        p_class_code: initialCode,
        p_student_id: Number(selectedStudentId),
        p_password: passwordInput.trim(),
        p_request_id: Number(lr.id),
        p_leave_date: targetDate,
        p_session_label: sessionText,
        p_reason: compiledReason,
      })
      if (error) throw error
      if (!data?.ok) {
        setErrorMsg(data?.error || 'Không cập nhật được đơn xin phép.')
        return
      }
      const updatedRow = data.request || {
        ...lr,
        leave_date: targetDate,
        session_label: sessionText,
        reason: compiledReason,
      }
      setLeaveRequests((prev) => prev.map((item) => (item.id === lr.id ? updatedRow : item)))
      handleCancelEditLeave()
      setStatusBanner('Đã cập nhật đơn xin phép thành công!')
    } catch (err) {
      setErrorMsg('Lỗi sửa đơn xin phép: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsUpdatingLeave(false)
    }
  }

  async function handleDeleteLeaveRequest(lr) {
    if (!window.confirm(`Xóa đơn xin nghỉ ngày ${formatVNDate(lr.leave_date)} (${lr.session_label})?`)) return
    setDeletingLeaveId(lr.id)
    setErrorMsg('')
    setStatusBanner('')
    try {
      const { data, error } = await supabase.rpc('delete_leave_request_member', {
        p_class_code: initialCode,
        p_student_id: Number(selectedStudentId),
        p_password: passwordInput.trim(),
        p_request_id: Number(lr.id),
      })
      if (error) throw error
      if (!data?.ok) {
        setErrorMsg(data?.error || 'Không xóa được đơn xin phép.')
        return
      }
      setLeaveRequests((prev) => prev.filter((item) => item.id !== lr.id))
      if (editingLeaveId === lr.id) handleCancelEditLeave()
      setStatusBanner('Đã xóa đơn xin phép (điểm danh có phép nếu đã duyệt vẫn được giữ nguyên).')
    } catch (err) {
      setErrorMsg('Lỗi xóa đơn xin phép: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setDeletingLeaveId(null)
    }
  }

  async function handleSendFeedback(e) {
    e.preventDefault()
    if (!selectedStudentId || !feedbackText.trim()) return
    setIsSendingFeedback(true)
    setStatusBanner('')
    setErrorMsg('')
    try {
      const { data, error } = await supabase.rpc('submit_member_feedback', {
        p_class_code: initialCode,
        p_student_id: Number(selectedStudentId),
        p_password: passwordInput.trim(),
        p_sender_role: senderRole,
        p_message: feedbackText.trim(),
      })
      if (error) throw error
      if (!data?.ok) {
        setErrorMsg(data?.error || 'Không gửi được ý kiến.')
        return
      }
      setFeedbackText('')
      setFeedbacks((prev) => (data.feedback ? [data.feedback, ...prev] : prev))
      setStatusBanner('Đã gửi ý kiến tới GVCN thành công!')
    } catch (err) {
      setErrorMsg('Lỗi gửi ý kiến: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSendingFeedback(false)
    }
  }

  async function handleChangeMemberPassword(e) {
    e.preventDefault()
    setErrorMsg('')
    setStatusBanner('')
    if (newMemberPwd.trim().length < 4) {
      setErrorMsg('Mật khẩu mới phải có ít nhất 4 ký tự.')
      return
    }
    if (newMemberPwd.trim() !== confirmMemberPwd.trim()) {
      setErrorMsg('Hai mật khẩu mới chưa trùng khớp.')
      return
    }
    setIsChangingPwd(true)
    try {
      const { data, error } = await supabase.rpc('change_student_member_password', {
        p_class_code: initialCode,
        p_student_id: Number(selectedStudentId),
        p_current_password: passwordInput.trim(),
        p_new_password: newMemberPwd.trim(),
      })
      if (error) throw error
      if (!data?.ok) {
        setErrorMsg(data?.error || 'Không đổi được mật khẩu.')
        return
      }
      setPasswordInput(newMemberPwd.trim())
      setNewMemberPwd('')
      setConfirmMemberPwd('')
      setShowChangePwdBox(false)
      setStatusBanner('Đã đổi mật khẩu cá nhân thành công!')
    } catch (err) {
      setErrorMsg('Lỗi đổi mật khẩu: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsChangingPwd(false)
    }
  }

  const plusPoints = scoreLogs
    .filter((l) => getLogPoints(l) > 0)
    .reduce((s, l) => s + getLogPoints(l), 0)
  const minusPoints = scoreLogs
    .filter((l) => getLogPoints(l) < 0)
    .reduce((s, l) => s + getLogPoints(l), 0)
  const totalPoints = plusPoints + minusPoints

  const activeScoreDate = selectedScoreDate || latestScoredDate || toLocalYMD()
  const dayLogs = useMemo(
    () => scoreLogs.filter((l) => String(l?.score_date || '').slice(0, 10) === activeScoreDate),
    [scoreLogs, activeScoreDate]
  )
  const dayPlus = dayLogs.filter((l) => getLogPoints(l) > 0).reduce((s, l) => s + getLogPoints(l), 0)
  const dayMinus = dayLogs.filter((l) => getLogPoints(l) < 0).reduce((s, l) => s + getLogPoints(l), 0)
  const dayTotal = dayPlus + dayMinus

  const absentRows = attendanceLogs.filter((a) => a.status === 'P' || a.status === 'K')
  const pCount = absentRows.filter((a) => a.status === 'P').length
  const kCount = absentRows.filter((a) => a.status === 'K').length

  const statusBadgeMap = {
    PENDING: { label: '⏳ Chờ GVCN duyệt', bg: '#fef3c7', color: '#b45309' },
    APPROVED: { label: '✓ Đã duyệt (khớp P)', bg: '#dcfce7', color: '#15803d' },
    REJECTED: { label: '✕ Không duyệt', bg: '#fee2e2', color: '#b91c1c' },
  }

  const yellowInputStyle = {
    background: '#fef08a',
    color: '#0f172a',
    border: '1px solid #eab308',
    borderRadius: '6px',
    padding: '4px 8px',
    fontWeight: 600,
    fontSize: '13.5px',
  }

  const quickSelectStyle = {
    background: '#ffffff',
    color: '#0f172a',
    border: '1px solid #94a3b8',
    borderRadius: '6px',
    padding: '3px 7px',
    fontWeight: 700,
    fontSize: '13.5px',
    cursor: 'pointer',
  }

  return (
    <section className="dashboard-content">
      <div className="sub-nav" style={{ marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
        <div>
          <h2 style={{ margin: 0 }}>
            🎒 Cổng Thành viên – Lớp {initialClass?.name || ''} ({initialClass?.school_year || '2026-2027'})
          </h2>
          <p className="subtitle" style={{ margin: '4px 0 0' }}>
            Xem điểm rèn luyện theo ngày, chuyên cần, xin phép nghỉ học &amp; trao đổi với GVCN
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {onRefresh && (
            <button
              type="button"
              className="nav-back-btn"
              onClick={async () => {
                setHasUserPickedDate(false)
                await onRefresh()
                if (selectedStudentId && passwordInput.trim()) {
                  await loadMemberPrivateData(selectedStudentId, passwordInput.trim(), true).catch(() => {})
                }
              }}
              disabled={isRefreshing}
            >
              {isRefreshing ? 'Đang tải...' : '🔄 Tải lại'}
            </button>
          )}
          {onBack && (
            <button type="button" className="nav-back-btn" onClick={onBack}>
              ← Về trang chọn cổng
            </button>
          )}
        </div>
      </div>

      {errorMsg && <div className="status-banner">{errorMsg}</div>}
      {statusBanner && <div className="status-banner">{statusBanner}</div>}

      {!isUnlocked ? (
        <div className="panel" style={{ maxWidth: '480px', margin: '0 auto' }}>
          <h3 style={{ marginTop: 0 }}>🔐 Chọn tên học sinh &amp; nhập mật khẩu</h3>
          {loadingList ? (
            <div style={{ color: '#64748b', padding: '12px 0' }}>Đang tải danh sách học sinh...</div>
          ) : students.length === 0 ? (
            <div style={{ color: '#64748b', padding: '12px 0' }}>Chưa có danh sách học sinh để hiển thị.</div>
          ) : (
            <form onSubmit={handleUnlock} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <label style={{ fontWeight: 600, fontSize: '14px' }}>Học sinh</label>
              <select
                value={selectedStudentId}
                onChange={(e) => setSelectedStudentId(e.target.value)}
                required
                style={{ padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
              >
                {students.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.full_name} (Tổ {st.group_number})
                  </option>
                ))}
              </select>

              <label style={{ fontWeight: 600, fontSize: '14px' }}>Mật khẩu</label>
              <input
                type="password"
                placeholder="Nhập mật khẩu thành viên..."
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                required
                style={{ padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
              />

              <button type="submit" className="primary-btn" disabled={isVerifying || !selectedStudentId}>
                {isVerifying ? 'Đang kiểm tra...' : '🔓 Mở xem thông tin'}
              </button>
            </form>
          )}
        </div>
      ) : (
        <>
          <div className="panel" style={{ marginBottom: '18px' }}>
            <div className="sub-nav" style={{ flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <h3 style={{ margin: 0 }}>
                  🌟 {selectedStudent?.full_name} · Tổ {selectedStudent?.group_number}
                </h3>
                <div style={{ fontSize: '13.5px', color: '#475569', marginTop: '4px' }}>
                  Tổng điểm toàn kỳ:{' '}
                  <strong style={{ color: totalPoints >= 0 ? '#15803d' : '#b91c1c' }}>
                    {totalPoints > 0 ? `+${totalPoints}` : totalPoints}đ
                  </strong>{' '}
                  (Cộng +{plusPoints} · Trừ {minusPoints}) · Vắng:{' '}
                  <strong style={{ color: '#0369a1' }}>P: {pCount}</strong> ·{' '}
                  <strong style={{ color: '#b91c1c' }}>K: {kCount}</strong>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="primary-btn"
                  style={{ background: '#0f766e' }}
                  onClick={() => {
                    setStudentNameInput((prev) => prev || selectedStudent?.full_name || '')
                    setShowLeaveForm((prev) => !prev)
                  }}
                >
                  {showLeaveForm ? '✕ Đóng đơn xin phép' : '📝 Xin phép nghỉ học'}
                </button>
                <button
                  type="button"
                  className="nav-back-btn"
                  onClick={() => setShowChangePwdBox((prev) => !prev)}
                >
                  🔑 Đổi mật khẩu
                </button>
              </div>
            </div>

            {showLeaveForm && (
              <form
                onSubmit={handleSubmitLeaveRequest}
                style={{
                  marginTop: '14px',
                  padding: '18px',
                  borderRadius: '10px',
                  background: '#ffffff',
                  border: '1px solid #cbd5e1',
                  color: '#0f172a',
                  fontSize: '14px',
                  lineHeight: 1.8,
                }}
              >
                <div style={{ textAlign: 'center', fontWeight: 700, fontSize: '14.5px' }}>
                  CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
                </div>
                <div style={{ textAlign: 'center', fontWeight: 700, textDecoration: 'underline', marginBottom: '8px' }}>
                  Độc lập – Tự do – Hạnh phúc
                </div>
                <div style={{ textAlign: 'center', fontWeight: 800, fontSize: '16px', marginBottom: '12px' }}>
                  ĐƠN XIN PHÉP
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                  <span>Kính gửi: - Ban Giám hiệu trường</span>
                  <input
                    type="text"
                    aria-label="Tên trường"
                    placeholder="Ghi tên trường..."
                    value={schoolNameInput}
                    onChange={(e) => setSchoolNameInput(e.target.value)}
                    style={{ ...yellowInputStyle, minWidth: '220px', flex: 1 }}
                  />
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', paddingLeft: '58px', marginTop: '6px' }}>
                  <span>- Giáo viên chủ nhiệm đồng kính gửi giáo viên bộ môn lớp</span>
                  <input
                    type="text"
                    aria-label="Tên lớp"
                    placeholder="Ghi lớp..."
                    value={classNameInput}
                    onChange={(e) => setClassNameInput(e.target.value)}
                    style={{ ...yellowInputStyle, width: '110px' }}
                  />
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginTop: '6px' }}>
                  <span>Tôi tên là:</span>
                  <input
                    type="text"
                    placeholder="Nhập họ tên phụ huynh..."
                    value={parentNameInput}
                    onChange={(e) => setParentNameInput(e.target.value)}
                    style={{ ...yellowInputStyle, minWidth: '240px', flex: 1 }}
                  />
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginTop: '6px' }}>
                  <span>Phụ huynh em:</span>
                  <input
                    type="text"
                    placeholder="Họ và tên học sinh..."
                    value={studentNameInput}
                    onChange={(e) => setStudentNameInput(e.target.value)}
                    style={{ ...yellowInputStyle, minWidth: '210px' }}
                  />
                  <span>, hiện đang học lớp</span>
                  <input
                    type="text"
                    aria-label="Lớp của học sinh"
                    placeholder="Ghi lớp..."
                    value={classNameInput}
                    onChange={(e) => setClassNameInput(e.target.value)}
                    style={{ ...yellowInputStyle, width: '100px' }}
                  />
                  <span>.</span>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginTop: '6px' }}>
                  <span>Hôm nay tôi làm đơn này xin phép cho con tôi được phép nghỉ học</span>
                  <select
                    aria-label="Số buổi nghỉ"
                    value={sessionCount}
                    onChange={(e) => setSessionCount(Number(e.target.value))}
                    style={quickSelectStyle}
                  >
                    {[1, 2, 3, 4, 5].map((num) => (
                      <option key={num} value={num}>
                        {num}
                      </option>
                    ))}
                  </select>
                  <span>buổi.</span>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginTop: '6px' }}>
                  <label htmlFor="leave-reason-input">Lý do:</label>
                  <input
                    id="leave-reason-input"
                    type="text"
                    placeholder="Nhập lý do xin nghỉ học (VD: ốm sốt, đi khám bệnh, việc gia đình...)*"
                    value={leaveReason}
                    onChange={(e) => setLeaveReason(e.target.value)}
                    required
                    style={{ ...yellowInputStyle, minWidth: '260px', flex: 1 }}
                  />
                </div>

                <p style={{ margin: '10px 0 6px' }}>
                  Trong khoảng thời gian xin nghỉ học, gia đình chúng tôi sẽ nhắc nhở, đôn đốc con em ghi chép bài và học bài đầy đủ để không bị mất lượng kiến thức do nghỉ học.
                </p>
                <p style={{ margin: '0 0 12px' }}>Tôi chân thành cảm ơn!</p>

                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '8px' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', fontStyle: 'italic' }}>
                    <input
                      type="text"
                      aria-label="Địa danh làm đơn"
                      placeholder="VD: Hà Nha, Thượng Đức, Đại Lộc..."
                      value={placeNameInput}
                      onChange={(e) => setPlaceNameInput(e.target.value)}
                      style={{ ...yellowInputStyle, fontStyle: 'normal', width: '210px' }}
                    />
                    <span>, ngày</span>
                    <select value={signDay} onChange={(e) => setSignDay(e.target.value)} style={quickSelectStyle}>
                      {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                        <option key={d} value={String(d)}>
                          {String(d).padStart(2, '0')}
                        </option>
                      ))}
                    </select>
                    <span>tháng</span>
                    <select value={signMonth} onChange={(e) => setSignMonth(e.target.value)} style={quickSelectStyle}>
                      {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                        <option key={m} value={String(m)}>
                          {String(m).padStart(2, '0')}
                        </option>
                      ))}
                    </select>
                    <span>năm</span>
                    <select value={signYear} onChange={(e) => setSignYear(e.target.value)} style={quickSelectStyle}>
                      {['2025', '2026', '2027', '2028', '2029', '2030'].map((y) => (
                        <option key={y} value={y}>
                          {y}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={{ width: '240px', textAlign: 'center', marginTop: '4px' }}>
                    <div style={{ fontWeight: 700, marginBottom: '6px' }}>Phụ huynh</div>
                    <input
                      type="text"
                      placeholder="Ký / ghi rõ họ tên..."
                      value={signNameInput}
                      onChange={(e) => setSignNameInput(e.target.value)}
                      style={{ ...yellowInputStyle, width: '100%', textAlign: 'center' }}
                    />
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '14px' }}>
                  <button type="submit" className="primary-btn" disabled={isSubmittingLeave || !leaveReason.trim()}>
                    {isSubmittingLeave ? 'Đang gửi đơn...' : '📤 Gửi đơn xin phép'}
                  </button>
                </div>
              </form>
            )}

            {showChangePwdBox && (
              <form onSubmit={handleChangeMemberPassword} className="inline-form" style={{ marginTop: '12px' }}>
                <input
                  type="password"
                  placeholder="Mật khẩu mới (>= 4 ký tự) *"
                  value={newMemberPwd}
                  onChange={(e) => setNewMemberPwd(e.target.value)}
                  minLength={4}
                  required
                />
                <input
                  type="password"
                  placeholder="Nhập lại mật khẩu mới *"
                  value={confirmMemberPwd}
                  onChange={(e) => setConfirmMemberPwd(e.target.value)}
                  minLength={4}
                  required
                />
                <button type="submit" className="primary-btn" disabled={isChangingPwd}>
                  {isChangingPwd ? 'Đang lưu...' : '💾 Lưu MK mới'}
                </button>
              </form>
            )}
          </div>

          <div className="panel" style={{ marginBottom: '18px', borderLeft: '4px solid #0284c7' }}>
            <div className="sub-nav" style={{ marginBottom: '10px', flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <h3 style={{ margin: 0 }}>
                  ⭐ Điểm rèn luyện ngày {formatVNDate(activeScoreDate)}
                  {latestScoredDate === activeScoreDate && latestScoredDate ? (
                    <span
                      style={{
                        marginLeft: '8px',
                        padding: '2px 8px',
                        borderRadius: '999px',
                        fontSize: '11.5px',
                        fontWeight: 700,
                        background: '#e0f2fe',
                        color: '#0369a1',
                      }}
                    >
                      Mới nhất
                    </span>
                  ) : null}
                </h3>
                <div style={{ fontSize: '13.5px', color: '#475569', marginTop: '4px' }}>
                  {dayLogs.length > 0 ? (
                    <>
                      Điểm ngày {formatVNDate(activeScoreDate)}:{' '}
                      <strong style={{ color: dayTotal >= 0 ? '#15803d' : '#b91c1c' }}>
                        {dayTotal > 0 ? `+${dayTotal}` : dayTotal}đ
                      </strong>{' '}
                      (Cộng +{dayPlus} · Trừ {dayMinus} · {dayLogs.length} lượt)
                    </>
                  ) : (
                    <span style={{ color: '#b45309', fontWeight: 600 }}>
                      Chưa chấm điểm cho ngày {formatVNDate(activeScoreDate)}.
                    </span>
                  )}
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <label style={{ fontSize: '13px', fontWeight: 600, color: '#334155' }}>Chọn ngày:</label>
                <input
                  type="date"
                  value={activeScoreDate}
                  onChange={(e) => {
                    if (e.target.value) {
                      setHasUserPickedDate(true)
                      setSelectedScoreDate(e.target.value)
                    }
                  }}
                  style={{
                    padding: '6px 10px',
                    borderRadius: '8px',
                    border: '1px solid #0284c7',
                    background: '#ffffff',
                    fontWeight: 600,
                  }}
                />
                {latestScoredDate && activeScoreDate !== latestScoredDate && (
                  <button
                    type="button"
                    className="nav-back-btn"
                    onClick={() => {
                      setHasUserPickedDate(false)
                      setSelectedScoreDate(latestScoredDate)
                    }}
                  >
                    Ngày mới nhất ({formatVNDate(latestScoredDate)})
                  </button>
                )}
              </div>
            </div>

                       <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                flexWrap: 'wrap',
                marginBottom: '12px',
                fontSize: '12.5px',
                color: '#64748b',
              }}
            >
              <span>
                Đã chấm <strong>{scoredDatesDesc.length}</strong> ngày trong kỳ
                {scoredDatesDesc.length > 0 && (
                  <>
                    {' '}· Gần nhất: <strong>{formatVNDate(scoredDatesDesc[0])}</strong> · Sớm nhất:{' '}
                    <strong>{formatVNDate(scoredDatesDesc[scoredDatesDesc.length - 1])}</strong>
                  </>
                )}
              </span>
              {latestScoredDate && activeScoreDate !== latestScoredDate && (
                <button
                  type="button"
                  onClick={() => {
                    setHasUserPickedDate(false)
                    setSelectedScoreDate(latestScoredDate)
                  }}
                  style={{
                    padding: '3px 10px',
                    borderRadius: '999px',
                    border: '1px solid #cbd5e1',
                    background: '#f8fafc',
                    color: '#0369a1',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Về ngày mới nhất
                </button>
              )}
            </div>

           

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>Tiêu chí</th><th style={{ width: '75px' }}>SL</th><th style={{ width: '95px' }}>Điểm</th><th>Người chấm</th></tr>
                </thead>
                <tbody>
                  {dayLogs.length === 0 ? (
                    <tr>
                      <td colSpan="4" className="empty-cell">
                                                Ngày {formatVNDate(activeScoreDate)} chưa có dữ liệu chấm điểm. Hãy chọn một ngày khác trên lịch
                        {latestScoredDate ? ` hoặc bấm "Ngày mới nhất" (${formatVNDate(latestScoredDate)}).` : '.'}
                      </td>
                    </tr>
                  ) : (
                    dayLogs.map((l) => {
                      const pts = getLogPoints(l)
                      const graderName = getGraderLabel(l, userNameMap)
                      return (
                        <tr key={l.id}>
                          <td><strong>{l.criterion_name || criteriaMap[l.criterion_id] || `Tiêu chí #${l.criterion_id}`}</strong></td>
                          <td>{l.quantity}</td>
                          <td>
                            <span className={pts >= 0 ? 'point-plus' : 'point-minus'}>
                              {pts > 0 ? `+${pts}` : pts}
                            </span>
                          </td>
                          <td style={{ color: '#0369a1', fontWeight: 600 }}>{graderName}</td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <PersonalProgressChart scoreLogs={scoreLogs} />

          <div className="panel" style={{ marginBottom: '18px', borderLeft: '4px solid #0f766e' }}>
            <h3 style={{ marginTop: 0, color: '#0f766e' }}>📝 Đơn xin phép nghỉ học đã gửi ({leaveRequests.length})</h3>
            {leaveRequests.length === 0 ? (
              <div style={{ fontSize: '13.5px', color: '#64748b' }}>Chưa có đơn xin phép nào.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {leaveRequests.map((lr) => {
                  const stBadge = statusBadgeMap[lr.status] || statusBadgeMap.PENDING
                  const isPending = lr.status === 'PENDING'
                  const isEditingThis = editingLeaveId === lr.id

                  return (
                    <div
                      key={lr.id}
                      style={{
                        padding: '10px 12px',
                        borderRadius: '8px',
                        background: '#f8fafc',
                        border: '1px solid #e2e8f0',
                        fontSize: '13.5px',
                      }}
                    >
                      {isEditingThis ? (
                        <form onSubmit={(e) => handleSaveEditLeave(e, lr)} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                          <strong style={{ color: '#0f766e' }}>✏️ Sửa đơn xin phép</strong>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                            <input
                              type="text"
                              value={editSchoolName}
                              onChange={(e) => setEditSchoolName(e.target.value)}
                              placeholder="Tên trường..."
                              style={{ ...yellowInputStyle, flex: 1, minWidth: '180px' }}
                            />
                            <input
                              type="text"
                              value={editClassName}
                              onChange={(e) => setEditClassName(e.target.value)}
                              placeholder="Lớp..."
                              style={{ ...yellowInputStyle, width: '110px' }}
                            />
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <label style={{ fontSize: '13px', fontWeight: 600 }}>Nghỉ:</label>
                              <select
                                value={editSessionCount}
                                onChange={(e) => setEditSessionCount(Number(e.target.value))}
                                style={quickSelectStyle}
                              >
                                {[1, 2, 3, 4, 5].map((num) => (
                                  <option key={num} value={num}>
                                    {num}
                                  </option>
                                ))}
                              </select>
                              <span style={{ fontSize: '13px', fontWeight: 600 }}>buổi</span>
                            </div>
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                            <input
                              type="text"
                              value={editParentName}
                              onChange={(e) => setEditParentName(e.target.value)}
                              placeholder="Tên phụ huynh..."
                              style={{ ...yellowInputStyle, flex: 1, minWidth: '180px' }}
                            />
                            <input
                              type="text"
                              value={editStudentName}
                              onChange={(e) => setEditStudentName(e.target.value)}
                              placeholder="Tên học sinh..."
                              style={{ ...yellowInputStyle, flex: 1, minWidth: '180px' }}
                            />
                          </div>
                          <input
                            type="text"
                            value={editLeaveReason}
                            onChange={(e) => setEditLeaveReason(e.target.value)}
                            placeholder="Lý do xin nghỉ học *"
                            required
                            style={yellowInputStyle}
                          />
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                            <input
                              type="text"
                              value={editPlaceName}
                              onChange={(e) => setEditPlaceName(e.target.value)}
                              placeholder="Địa danh (VD: Hà Nha, Đại Lộc...)"
                              style={{ ...yellowInputStyle, flex: 1, minWidth: '180px' }}
                            />
                            <input
                              type="text"
                              value={editSignName}
                              onChange={(e) => setEditSignName(e.target.value)}
                              placeholder="Ký / ghi rõ họ tên..."
                              style={{ ...yellowInputStyle, flex: 1, minWidth: '180px' }}
                            />
                          </div>
                          <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                            <button type="submit" className="primary-btn" disabled={isUpdatingLeave || !editLeaveReason.trim()} style={{ padding: '6px 12px', fontSize: '12.5px' }}>
                              {isUpdatingLeave ? 'Đang lưu...' : '💾 Lưu đơn'}
                            </button>
                            <button
                              type="button"
                              onClick={handleCancelEditLeave}
                              style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', cursor: 'pointer', fontSize: '12.5px' }}
                            >
                              Hủy
                            </button>
                          </div>
                        </form>
                      ) : (
                        <>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <div>
                              <strong>Đơn ngày {formatVNDate(lr.leave_date)}</strong> · <strong>{lr.session_label}</strong>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <span
                                style={{
                                  padding: '3px 10px',
                                  borderRadius: '999px',
                                  fontSize: '12px',
                                  fontWeight: 700,
                                  background: stBadge.bg,
                                  color: stBadge.color,
                                }}
                              >
                                {stBadge.label}
                              </span>
                              {isPending && (
                                <button
                                  type="button"
                                  onClick={() => handleStartEditLeave(lr)}
                                  style={{
                                    padding: '3px 9px',
                                    borderRadius: '6px',
                                    border: '1px solid #0284c7',
                                    background: '#e0f2fe',
                                    color: '#0369a1',
                                    cursor: 'pointer',
                                    fontSize: '12px',
                                    fontWeight: 600,
                                  }}
                                >
                                  ✏️ Sửa
                                </button>
                              )}
                              <button
                                type="button"
                                className="danger-link"
                                disabled={deletingLeaveId === lr.id}
                                onClick={() => handleDeleteLeaveRequest(lr)}
                                style={{ fontSize: '12px' }}
                              >
                                {deletingLeaveId === lr.id ? 'Đang xóa...' : 'Xóa'}
                              </button>
                            </div>
                          </div>
                          <div style={{ marginTop: '4px', color: '#334155', whiteSpace: 'pre-wrap' }}>{lr.reason}</div>
                                                   {lr.teacher_note && (
                            <div style={{ marginTop: '4px', fontSize: '12.5px', color: '#0369a1' }}>
                              Lời nhắn GVCN: {lr.teacher_note}
                            </div>
                          )}
                          {lr.teacher_reply && (
                            <div
                              style={{
                                marginTop: '6px',
                                padding: '7px 10px',
                                borderRadius: '6px',
                                background: lr.status === 'REJECTED' ? '#fef2f2' : '#f0fdf4',
                                border: `1px solid ${lr.status === 'REJECTED' ? '#fecaca' : '#bbf7d0'}`,
                                color: lr.status === 'REJECTED' ? '#991b1b' : '#14532d',
                                fontSize: '12.5px',
                                whiteSpace: 'pre-wrap',
                              }}
                            >
                              <strong>💬 Phản hồi của GVCN:</strong> {lr.teacher_reply}
                            </div>
                          )}

                        </>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <div className="panel" style={{ marginBottom: '18px' }}>
            <h3 style={{ marginTop: 0 }}>💬 Gửi ý kiến tới GVCN</h3>
            <form onSubmit={handleSendFeedback} style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '14px' }}>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <label style={{ fontSize: '13.5px', fontWeight: 600 }}>Người gửi:</label>
                <select
                  value={senderRole}
                  onChange={(e) => setSenderRole(e.target.value)}
                  style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff' }}
                >
                  <option value="Phụ huynh">Phụ huynh</option>
                  <option value="Học sinh">Học sinh</option>
                </select>
              </div>
              <textarea
                rows={2}
                className="bulk-textarea"
                placeholder="Nhập lời nhắn hoặc góp ý gửi thầy/cô chủ nhiệm..."
                value={feedbackText}
                onChange={(e) => setFeedbackText(e.target.value)}
                required
              />
              <button type="submit" className="primary-btn" disabled={isSendingFeedback || !feedbackText.trim()}>
                {isSendingFeedback ? 'Đang gửi...' : '📤 Gửi ý kiến'}
              </button>
            </form>

            {feedbacks.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {feedbacks.map((fb) => (
                  <div
                    key={fb.id}
                    style={{
                      padding: '10px 12px',
                      borderRadius: '8px',
                      background: '#f8fafc',
                      border: '1px solid #e2e8f0',
                      fontSize: '13.5px',
                    }}
                  >
                    <div>
                      <strong>{fb.sender_role}</strong> · <span style={{ color: '#64748b' }}>{formatVNDate(fb.feedback_date)}</span>
                    </div>
                    <div style={{ marginTop: '4px', whiteSpace: 'pre-wrap' }}>{fb.message}</div>
                    {fb.teacher_reply && (
                      <div style={{ marginTop: '6px', padding: '6px 10px', borderRadius: '6px', background: '#f0fdf4', color: '#14532d' }}>
                        <strong>GVCN trả lời:</strong> {fb.teacher_reply}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  )
}