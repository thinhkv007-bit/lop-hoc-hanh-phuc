import { useEffect, useRef, useState } from 'react'
import * as XLSX from 'xlsx'
import { createClient } from '@supabase/supabase-js'
import { supabase } from './supabaseClient'
import ClassPresentationModal from './ClassPresentationModal'

const MAX_ANN_IMAGES = 4

const SCHOOL_YEAR_OPTIONS = [
  '2025-2026', '2026-2027', '2027-2028', '2028-2029', '2029-2030',
  '2030-2031', '2031-2032', '2032-2033', '2033-2034', '2034-2035',
]

function generateClassCode(className) {
  const prefix = String(className || 'LOP').replace(/[^a-zA-Z0-9]/g, '').toUpperCase()
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let rand = ''
  for (let i = 0; i < 4; i++) rand += chars[Math.floor(Math.random() * chars.length)]
  return `${prefix}${rand}`
}

function leaderToInternalEmail(input, classCode) {
  const trimmed = input.trim()
  if (trimmed.includes('@')) return trimmed.toLowerCase()
  const slug = trimmed
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .toLowerCase().replace(/[^a-z0-9]/g, '')
  const codeSlug = String(classCode || '').toLowerCase().replace(/[^a-z0-9]/g, '')
  return codeSlug ? `${slug}.${codeSlug}@lophoc.vn` : `${slug}@lophoc.vn`
}

function parseClassNameParts(name) {
  const raw = String(name || '').trim()
  if (raw.includes('/')) {
    const [grade, num] = raw.split('/')
    return { grade: grade.trim() || '6', num: num.trim() || '1' }
  }
  return { grade: '6', num: '1' }
}

function toLocalYMD(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function getPreviousSchoolDayYMD() {
  const d = new Date()
  const day = d.getDay()
  if (day === 1) d.setDate(d.getDate() - 2)
  else if (day === 0) d.setDate(d.getDate() - 1)
  else d.setDate(d.getDate() - 1)
  return toLocalYMD(d)
}

function formatVNDate(ymd) {
  if (!ymd) return ''
  const clean = String(ymd).slice(0, 10)
  const [y, m, d] = clean.split('-')
  return !y || !m || !d ? ymd : `${d}/${m}/${y}`
}

async function compressImageToCompactDataUrl(file, maxBytes = 500 * 1024) {
  if (!file || !file.type.startsWith('image/')) {
    throw new Error('Vui lòng chọn tệp hình ảnh hợp lệ (JPG, PNG, WEBP).')
  }
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(new Error('Không đọc được tệp ảnh.'))
    reader.readAsDataURL(file)
  })

  const img = await new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Không tải được hình ảnh.'))
    image.src = dataUrl
  })

  const maxSide = 960
  let width = img.width
  let height = img.height
  if (width > maxSide || height > maxSide) {
    if (width >= height) {
      height = Math.round((height * maxSide) / width)
      width = maxSide
    } else {
      width = Math.round((width * maxSide) / height)
      height = maxSide
    }
  }

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  ctx.drawImage(img, 0, 0, width, height)

  let quality = 0.82
  let out = canvas.toDataURL('image/jpeg', quality)
  while (out.length * 0.75 > maxBytes && quality > 0.35) {
    quality -= 0.1
    out = canvas.toDataURL('image/jpeg', quality)
  }
  if (out.length * 0.75 > maxBytes) {
    throw new Error('Ảnh vẫn vượt quá 500 KB sau khi nén, hãy chọn ảnh nhẹ hơn.')
  }
  return out
}

function parseAnnouncementImages(imageUrlField) {
  if (!imageUrlField) return []
  const raw = String(imageUrlField).trim()
  if (raw.startsWith('[')) {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        return parsed.filter((u) => typeof u === 'string' && u.trim()).slice(0, MAX_ANN_IMAGES)
      }
    } catch {
      // Fallback sang chuỗi đơn
    }
  }
  return [raw]
}

function serializeAnnouncementImages(urls) {
  const cleanList = (urls || []).filter(Boolean).slice(0, MAX_ANN_IMAGES)
  if (cleanList.length === 0) return null
  if (cleanList.length === 1) return cleanList[0]
  return JSON.stringify(cleanList)
}

function detectAnnouncementCategory(item) {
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

function stripCategoryPrefix(title) {
  return String(title || '')
    .replace(/^\[(THÔNG BÁO|HOẠT ĐỘNG)\]\s*/i, '')
    .trim()
}

function applyCategoryPrefix(title, category) {
  const clean = stripCategoryPrefix(title)
  if (!clean) return ''
  const upper = clean.toUpperCase()
  if (category === 'ACTIVITY') {
    if (upper.startsWith('HOẠT ĐỘNG')) return clean
    return `[Hoạt động] ${clean}`
  }
  if (upper.startsWith('THÔNG BÁO')) return clean
  return `[Thông báo] ${clean}`
}

function getCurrentWeekRange() {
  const now = new Date()
  const day = now.getDay()
  const diffToMonday = day === 0 ? 6 : day - 1
  const monday = new Date(now)
  monday.setDate(now.getDate() - diffToMonday)
  const sunday = new Date(monday)
  sunday.setDate(monday.getDate() + 6)
  return { start: toLocalYMD(monday), end: toLocalYMD(sunday) }
}

function getCurrentMonthRange() {
  const now = new Date()
  const firstDay = new Date(now.getFullYear(), now.getMonth(), 1)
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0)
  return { start: toLocalYMD(firstDay), end: toLocalYMD(lastDay) }
}

export default function TeacherDashboard({ currentUser, initialTab = 'home', onActiveClassChange }) {
  const [activeTab, setActiveTab] = useState(initialTab)
  const [teacherId, setTeacherId] = useState(currentUser?.id || null)
  const [allClasses, setAllClasses] = useState([])
  const [activeClass, setActiveClass] = useState(null)
  const [students, setStudents] = useState([])
  const [criteria, setCriteria] = useState([])
  const [scoreLogs, setScoreLogs] = useState([])
  const [attendanceLogs, setAttendanceLogs] = useState([])
  const [profiles, setProfiles] = useState([])
  const [allProfiles, setAllProfiles] = useState([])
  const [assignments, setAssignments] = useState([])
  const [announcements, setAnnouncements] = useState([])
  const [annCategoryInput, setAnnCategoryInput] = useState('NOTICE')
  const [annTitleInput, setAnnTitleInput] = useState('')
  const [annContentInput, setAnnContentInput] = useState('')
  const [annImageList, setAnnImageList] = useState([])
  const [annImageInfo, setAnnImageInfo] = useState('')
  const [annVideoUrlInput, setAnnVideoUrlInput] = useState('')
  const [annPinnedInput, setAnnPinnedInput] = useState(true)
  const [annDateInput, setAnnDateInput] = useState(() => toLocalYMD())
  const [isSavingAnnouncement, setIsSavingAnnouncement] = useState(false)
  const [annFilterCategory, setAnnFilterCategory] = useState('ALL')
  const [annSortMode, setAnnSortMode] = useState('NEWEST')
  const [editingAnnouncementId, setEditingAnnouncementId] = useState(null)
  const [editAnnCategory, setEditAnnCategory] = useState('NOTICE')
  const [editAnnTitle, setEditAnnTitle] = useState('')
  const [editAnnContent, setEditAnnContent] = useState('')
  const [editAnnImageList, setEditAnnImageList] = useState([])
  const [editAnnImageInfo, setEditAnnImageInfo] = useState('')
  const [editAnnVideoUrl, setEditAnnVideoUrl] = useState('')
  const [editAnnPinned, setEditAnnPinned] = useState(true)
  const [editAnnDate, setEditAnnDate] = useState(() => toLocalYMD())
  const [isUpdatingAnnouncement, setIsUpdatingAnnouncement] = useState(false)
  const [feedbacks, setFeedbacks] = useState([])
  const [feedbackFilter, setFeedbackFilter] = useState('ALL')
  const [leaveRequests, setLeaveRequests] = useState([])
  const [leaveFilter, setLeaveFilter] = useState('PENDING')
  const [reviewingLeaveId, setReviewingLeaveId] = useState(null)
  const [deletingLeaveId, setDeletingLeaveId] = useState(null)
  const [viewingLeaveRequest, setViewingLeaveRequest] = useState(null)
    const [replyingLeaveId, setReplyingLeaveId] = useState(null)
  const [leaveReplyDraft, setLeaveReplyDraft] = useState('')
  const [isSavingLeaveReply, setIsSavingLeaveReply] = useState(false)

  const [replyingFeedbackId, setReplyingFeedbackId] = useState(null)
  const [replyDraftText, setReplyDraftText] = useState('')
  const [isSendingReply, setIsSendingReply] = useState(false)
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')

  const [checkUpdateDate, setCheckUpdateDate] = useState(() => toLocalYMD())
  const [classOffDays, setClassOffDays] = useState([])

  useEffect(() => {
    if (!activeClass?.id) {
      setClassOffDays([])
      return
    }
    try {
      const raw = localStorage.getItem(`lhhp_class_off_days_${activeClass.id}`)
      const parsed = raw ? JSON.parse(raw) : []
      setClassOffDays(Array.isArray(parsed) ? parsed : [])
    } catch {
      setClassOffDays([])
    }
  }, [activeClass?.id])

  function handleToggleClassOffDay(dateKey) {
    if (!activeClass?.id || !dateKey) return
    setClassOffDays((prev) => {
      const exists = prev.includes(dateKey)
      const next = exists ? prev.filter((d) => d !== dateKey) : [...prev, dateKey]
      try {
        localStorage.setItem(`lhhp_class_off_days_${activeClass.id}`, JSON.stringify(next))
      } catch {
        // Bỏ qua nếu trình duyệt chặn localStorage
      }
      setMessage(
        exists
          ? `Đã bỏ đánh dấu ngày nghỉ cho ngày ${formatVNDate(dateKey)} (Lớp ${activeClass.name}).`
          : `Đã đánh dấu ngày ${formatVNDate(dateKey)}: Hôm nay lớp nghỉ (Lớp ${activeClass.name}).`
      )
      return next
    })
  }

  const [lockDateInput, setLockDateInput] = useState('')
  const [isSavingLockDate, setIsSavingLockDate] = useState(false)
  const [isSavingBanner, setIsSavingBanner] = useState(false)
  const [isCloningCriteria, setIsCloningCriteria] = useState(false)
  const [showPresentationModal, setShowPresentationModal] = useState(false)

  const [attViewMode, setAttViewMode] = useState('DAY')
  const [attSummaryRange, setAttSummaryRange] = useState('THIS_WEEK')
  const [attStartDate, setAttStartDate] = useState(() => getCurrentWeekRange().start)
  const [attEndDate, setAttEndDate] = useState(() => getCurrentWeekRange().end)
  const [attFilterDate, setAttFilterDate] = useState(() => toLocalYMD())
  const [attFilterGroup, setAttFilterGroup] = useState('ALL')
  const [attFilterSession, setAttFilterSession] = useState('ALL')
  const [isRefreshingAttendance, setIsRefreshingAttendance] = useState(false)

  const [showTeacherPasswordBox, setShowTeacherPasswordBox] = useState(false)
  const [newTeacherPassword, setNewTeacherPassword] = useState('')
  const [confirmTeacherPassword, setConfirmTeacherPassword] = useState('')
  const [isUpdatingTeacherPassword, setIsUpdatingTeacherPassword] = useState(false)

  const [memberPasswordInput, setMemberPasswordInput] = useState('123456')
  const [isSavingMemberPassword, setIsSavingMemberPassword] = useState(false)

  const [newClassYear, setNewClassYear] = useState('2026-2027')
  const [customNewYear, setCustomNewYear] = useState('')
  const [newClassGrade, setNewClassGrade] = useState('6')
  const [newClassNumber, setNewClassNumber] = useState('1')
  const [newClassGroups, setNewClassGroups] = useState(4)
  const [activateNewClass, setActivateNewClass] = useState(true)
  const [isCreatingClass, setIsCreatingClass] = useState(false)
  const [isSwitchingClass, setIsSwitchingClass] = useState(false)

  const [editingClassId, setEditingClassId] = useState(null)
  const [editClassYear, setEditClassYear] = useState('2026-2027')
  const [editClassGrade, setEditClassGrade] = useState('7')
  const [editClassNumber, setEditClassNumber] = useState('5')
  const [editClassGroups, setEditClassGroups] = useState(4)
  const [editClassCode, setEditClassCode] = useState('')
  const [isUpdatingClass, setIsUpdatingClass] = useState(false)

  const [filterGroup, setFilterGroup] = useState('ALL')
  const [selectedStudentIds, setSelectedStudentIds] = useState([])
  const [isBulkDeleting, setIsBulkDeleting] = useState(false)
  const [resettingStudentId, setResettingStudentId] = useState(null)
  const [resettingLeaderUserId, setResettingLeaderUserId] = useState(null)
  const [fullName, setFullName] = useState('')
  const [studentCode, setStudentCode] = useState('')
  const [gender, setGender] = useState('Nam')
  const [groupNumber, setGroupNumber] = useState(1)
  const [groupRole, setGroupRole] = useState('Thành viên')
  const [isSaving, setIsSaving] = useState(false)

  const [showBulkImport, setShowBulkImport] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const [defaultBulkGroup, setDefaultBulkGroup] = useState(1)
  const [bulkPreview, setBulkPreview] = useState([])
  const [isBulkSaving, setIsBulkSaving] = useState(false)

  const [newCriterionName, setNewCriterionName] = useState('')
  const [newCriterionType, setNewCriterionType] = useState('PLUS')
  const [newCriterionPoints, setNewCriterionPoints] = useState(2)
  const [newCriterionUnit, setNewCriterionUnit] = useState('lần')
  const [isAddingCriterion, setIsAddingCriterion] = useState(false)

  const [selectedLeaderId, setSelectedLeaderId] = useState('')
  const [assignGroupNumber, setAssignGroupNumber] = useState(1)
  const [isAssignSaving, setIsAssignSaving] = useState(false)
  const [isRotatingAssignments, setIsRotatingAssignments] = useState(false)

  const [newLeaderName, setNewLeaderName] = useState('')
  const [newLeaderPassword, setNewLeaderPassword] = useState('123456')
  const [newLeaderGroup, setNewLeaderGroup] = useState(2)
  const [isCreatingLeader, setIsCreatingLeader] = useState(false)

  const [timeFilter, setTimeFilter] = useState('ALL')
  const [customStartDate, setCustomStartDate] = useState(() => getCurrentWeekRange().start)
  const [customEndDate, setCustomEndDate] = useState(() => getCurrentWeekRange().end)
  const [logGroupFilter, setLogGroupFilter] = useState('ALL')

  const [selectedParentStudentId, setSelectedParentStudentId] = useState('')
  const [parentExtraNote, setParentExtraNote] = useState('')

  const editLogFormRef = useRef(null)
  const [editingLogId, setEditingLogId] = useState(null)
  const [editLogStudentId, setEditLogStudentId] = useState('')
  const [editLogCriterionId, setEditLogCriterionId] = useState('')
  const [editLogQuantity, setEditLogQuantity] = useState(1)
  const [editLogDate, setEditLogDate] = useState('')
  const [editLogNote, setEditLogNote] = useState('')
  const [isUpdatingLog, setIsUpdatingLog] = useState(false)

  useEffect(() => { if (initialTab) setActiveTab(initialTab) }, [initialTab])
  useEffect(() => { loadInitialData() }, [])
  useEffect(() => {
    if (students.length > 0 && !selectedParentStudentId) setSelectedParentStudentId(String(students[0].id))
  }, [students])

  async function handleUploadClassBanner(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !activeClass) return
    setIsSavingBanner(true)
    setMessage('')
    try {
      const compactUrl = await compressImageToCompactDataUrl(file, 500 * 1024)
      const { data, error } = await supabase
        .from('classes')
        .update({ banner_url: compactUrl })
        .eq('id', activeClass.id)
        .select()
        .single()
      if (error) throw error
      setActiveClass(data)
      setAllClasses((prev) => prev.map((c) => (c.id === data.id ? data : c)))
      if (onActiveClassChange) onActiveClassChange(data)
      const approxKB = Math.round((compactUrl.length * 0.75) / 1024)
      setMessage(`Đã cập nhật hình nền Lớp ${data.name} (~${approxKB} KB) thành công!`)
    } catch (err) {
      setMessage('Không cập nhật được hình nền: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSavingBanner(false)
    }
  }

  async function handleRemoveClassBanner() {
    if (!activeClass?.banner_url) return
    if (!window.confirm(`Xóa hình nền riêng của Lớp ${activeClass.name} và quay về màu xanh mặc định?`)) return
    setIsSavingBanner(true)
    setMessage('')
    try {
      const { data, error } = await supabase
        .from('classes')
        .update({ banner_url: null })
        .eq('id', activeClass.id)
        .select()
        .single()
      if (error) throw error
      setActiveClass(data)
      setAllClasses((prev) => prev.map((c) => (c.id === data.id ? data : c)))
      if (onActiveClassChange) onActiveClassChange(data)
      setMessage(`Đã đưa hình nền Lớp ${data.name} về màu xanh mặc định.`)
    } catch (err) {
      setMessage('Không xóa được hình nền: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSavingBanner(false)
    }
  }

  async function loadInitialData(keepMessage = false) {
    setLoading(true)
    if (!keepMessage) setMessage('')
    try {
      let uid = currentUser?.id
      if (!uid) {
        const { data: userRes } = await supabase.auth.getUser()
        uid = userRes?.user?.id || null
      }
      setTeacherId(uid)

      const { data: classList, error: classErr } = await supabase
        .from('classes').select('*').eq('teacher_id', uid)
        .order('school_year', { ascending: false }).order('name', { ascending: true })
      if (classErr) throw classErr
      const classesArr = classList || []
      setAllClasses(classesArr)

      const classData = classesArr.find((c) => c.is_active) || classesArr[0] || null
      setActiveClass(classData)
      setMemberPasswordInput(classData?.member_password || '123456')
      setLockDateInput(classData?.locked_until_date || '')
      if (onActiveClassChange) onActiveClassChange(classData)
      if (classesArr.length === 0) setActiveTab('classes')

      let { data: criteriaData, error: criteriaErr } = await supabase
        .from('scoring_criteria').select('*').eq('teacher_id', uid).order('id', { ascending: true })
      if (criteriaErr) throw criteriaErr
      if ((!criteriaData || criteriaData.length === 0) && uid) {
        await supabase.rpc('seed_default_criteria_for_teacher', { p_teacher_id: uid })
        const reloadCr = await supabase
          .from('scoring_criteria').select('*').eq('teacher_id', uid).order('id', { ascending: true })
        criteriaData = reloadCr.data || []
      }
      setCriteria(criteriaData || [])

      const { data: profileData } = await supabase.from('profiles').select('*')
      const allProf = profileData || []
      setAllProfiles(allProf)
      const leaderProfiles = allProf.filter((p) => p.role !== 'ADMIN')
      setProfiles(leaderProfiles)
      if (leaderProfiles.length > 0 && !selectedLeaderId) setSelectedLeaderId(leaderProfiles[0].id)

      if (classData) {
        const { data: studentData, error: studentErr } = await supabase
          .from('students').select('*').eq('class_id', classData.id)
          .order('group_number', { ascending: true }).order('full_name', { ascending: true })
        if (studentErr) throw studentErr
        const stList = studentData || []
        setStudents(stList)
        setSelectedStudentIds([])
        setFilterGroup('ALL')
        setLogGroupFilter('ALL')
        setAttFilterGroup('ALL')
        setAttFilterSession('ALL')
        setEditingLogId(null)
        if (stList.length > 0) {
          setSelectedParentStudentId((prev) =>
            stList.some((s) => String(s.id) === String(prev)) ? prev : String(stList[0].id)
          )
          const studentIds = stList.map((s) => s.id)
          const { data: logData, error: logErr } = await supabase
            .from('student_score_logs').select('*').in('student_id', studentIds)
            .order('score_date', { ascending: false }).order('created_at', { ascending: false })
          if (logErr) throw logErr
          setScoreLogs(logData || [])

          const { data: attData } = await supabase
            .from('student_attendance_logs').select('*').in('student_id', studentIds)
            .order('attendance_date', { ascending: false }).order('session_label', { ascending: true })
          setAttendanceLogs(attData || [])
        } else {
          setScoreLogs([])
          setAttendanceLogs([])
        }

        const { data: assignData } = await supabase
          .from('grading_assignments').select('*').eq('class_id', classData.id)
          .is('revoked_at', null).order('assigned_group', { ascending: true })
        setAssignments(assignData || [])

        const { data: annData } = await supabase
          .from('class_announcements')
          .select('*')
          .eq('class_id', classData.id)
          .order('is_pinned', { ascending: false })
          .order('created_at', { ascending: false })
        setAnnouncements(annData || [])

        const { data: fbData } = await supabase
          .rpc('get_class_feedbacks_for_teacher', { p_class_id: classData.id })
        setFeedbacks(fbData || [])
        const { data: leaveRes } = await supabase
          .rpc('get_class_leave_requests_for_teacher', { p_class_id: classData.id })
        setLeaveRequests(leaveRes?.ok ? leaveRes.requests || [] : [])
      } else {
        setStudents([])
        setScoreLogs([])
        setAttendanceLogs([])
        setAssignments([])
        setAnnouncements([])
        setFeedbacks([])
        setLeaveRequests([])
      }
    } catch (err) {
      setMessage('Không tải được dữ liệu: ' + (err.message || 'Lỗi không xác định'))
    } finally {
      setLoading(false)
    }
  }

  async function handleSelectAnnouncementImage(e) {
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    if (files.length === 0) return
    setMessage('')

    const remainingSlots = MAX_ANN_IMAGES - annImageList.length
    if (remainingSlots <= 0) {
      setMessage(`Mỗi bài đăng tối đa ${MAX_ANN_IMAGES} ảnh gọn nhẹ. Hãy xóa bớt ảnh trước khi thêm mới.`)
      return
    }

    const batch = files.slice(0, remainingSlots)
    try {
      const compressed = []
      let totalKB = 0
      for (const f of batch) {
        const compactUrl = await compressImageToCompactDataUrl(f, 500 * 1024)
        compressed.push(compactUrl)
        totalKB += Math.round((compactUrl.length * 0.75) / 1024)
      }
      const nextList = [...annImageList, ...compressed]
      setAnnImageList(nextList)
      setAnnImageInfo(`Đã chọn ${nextList.length}/${MAX_ANN_IMAGES} ảnh · thêm đợt này ~${totalKB} KB`)
      if (files.length > remainingSlots) {
        setMessage(`Chỉ nhận tối đa ${MAX_ANN_IMAGES} ảnh/bài, đã thêm ${batch.length} ảnh đầu tiên.`)
      }
    } catch (err) {
      setMessage(err.message || 'Không xử lý được hình ảnh.')
    }
  }

  function handleRemoveNewAnnImage(idxToRemove) {
    const nextList = annImageList.filter((_, i) => i !== idxToRemove)
    setAnnImageList(nextList)
    setAnnImageInfo(nextList.length > 0 ? `Đang chọn ${nextList.length}/${MAX_ANN_IMAGES} ảnh gọn nhẹ` : '')
  }

    async function handleCreateAnnouncement(e) {
    e.preventDefault()
    if (!activeClass) return
    const formattedTitle = applyCategoryPrefix(annTitleInput, annCategoryInput)
    const cleanContent = annContentInput.trim()
    const cleanVideoUrl = annVideoUrlInput.trim()
    if (!formattedTitle || !cleanContent) return

    // Đổi ngày thầy chọn (YYYY-MM-DD) sang mốc thời gian lưu ở Supabase
    const createdAtIso = annDateInput
      ? new Date(`${annDateInput}T08:00:00+07:00`).toISOString()
      : new Date().toISOString()

    setIsSavingAnnouncement(true)
    setMessage('')
    try {
      const { data, error } = await supabase
        .from('class_announcements')
        .insert([
          {
            class_id: activeClass.id,
            title: formattedTitle,
            content: cleanContent,
            image_url: serializeAnnouncementImages(annImageList),
            video_url: cleanVideoUrl || null,
            is_pinned: Boolean(annPinnedInput),
            created_by: teacherId,
            created_at: createdAtIso, // <-- Dòng mới thêm
          },
        ])
        .select()
        .single()
      if (error) throw error

      // Sắp xếp lại: ưu tiên bài ghim, sau đó theo ngày đăng mới nhất
      setAnnouncements((prev) =>
        [data, ...prev].sort(
          (a, b) =>
            Number(b.is_pinned) - Number(a.is_pinned) ||
            (b.created_at || '').localeCompare(a.created_at || '')
        )
      )

      setAnnTitleInput('')
      setAnnContentInput('')
      setAnnImageList([])
      setAnnImageInfo('')
      setAnnVideoUrlInput('')
      setAnnDateInput(toLocalYMD()) // <-- Reset ô ngày về hôm nay
      setAnnPinnedInput(true)
      setMessage('Đã đăng bài lên Bảng tin của lớp thành công!')
    } catch (err) {
      setMessage('Không đăng được bài: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSavingAnnouncement(false)
    }
  }


   function handleStartEditAnnouncement(ann) {
    const existingImgs = parseAnnouncementImages(ann.image_url)
    setEditingAnnouncementId(ann.id)
    setEditAnnCategory(detectAnnouncementCategory(ann))
    setEditAnnTitle(stripCategoryPrefix(ann.title))
    setEditAnnContent(ann.content || '')
    setEditAnnImageList(existingImgs)
    setEditAnnImageInfo(existingImgs.length > 0 ? `Đang dùng ${existingImgs.length}/${MAX_ANN_IMAGES} ảnh` : '')
    setEditAnnVideoUrl(ann.video_url || '')
    setEditAnnPinned(Boolean(ann.is_pinned))
    setEditAnnDate(ann.created_at ? toLocalYMD(new Date(ann.created_at)) : toLocalYMD()) // <-- Dòng mới thêm
    setMessage('')
  }


  function handleCancelEditAnnouncement() {
    setEditingAnnouncementId(null)
    setEditAnnTitle('')
    setEditAnnContent('')
    setEditAnnImageList([])
    setEditAnnImageInfo('')
    setEditAnnVideoUrl('')
  }

  async function handleSelectEditAnnouncementImage(e) {
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    if (files.length === 0) return
    setMessage('')

    const remainingSlots = MAX_ANN_IMAGES - editAnnImageList.length
    if (remainingSlots <= 0) {
      setMessage(`Mỗi bài đăng tối đa ${MAX_ANN_IMAGES} ảnh gọn nhẹ.`)
      return
    }

    try {
      const compressed = []
      for (const f of files.slice(0, remainingSlots)) {
        const compactUrl = await compressImageToCompactDataUrl(f, 500 * 1024)
        compressed.push(compactUrl)
      }
      const nextList = [...editAnnImageList, ...compressed]
      setEditAnnImageList(nextList)
      setEditAnnImageInfo(`Đang có ${nextList.length}/${MAX_ANN_IMAGES} ảnh gọn nhẹ`)
    } catch (err) {
      setMessage(err.message || 'Không xử lý được hình ảnh.')
    }
  }

  function handleRemoveEditAnnImage(idxToRemove) {
    const nextList = editAnnImageList.filter((_, i) => i !== idxToRemove)
    setEditAnnImageList(nextList)
    setEditAnnImageInfo(nextList.length > 0 ? `Đang có ${nextList.length}/${MAX_ANN_IMAGES} ảnh gọn nhẹ` : '')
  }

    async function handleSaveEditAnnouncement(e, ann) {
    e.preventDefault()
    const formattedTitle = applyCategoryPrefix(editAnnTitle, editAnnCategory)
    const cleanContent = editAnnContent.trim()
    const cleanVideoUrl = editAnnVideoUrl.trim()
    if (!formattedTitle || !cleanContent) return

    const updatedCreatedAt = editAnnDate
      ? new Date(`${editAnnDate}T08:00:00+07:00`).toISOString()
      : ann.created_at

    setIsUpdatingAnnouncement(true)
    setMessage('')
    try {
      const { data, error } = await supabase
        .from('class_announcements')
        .update({
          title: formattedTitle,
          content: cleanContent,
          image_url: serializeAnnouncementImages(editAnnImageList),
          video_url: cleanVideoUrl || null,
          is_pinned: Boolean(editAnnPinned),
          created_at: updatedCreatedAt,
        })
        .eq('id', ann.id)
        .select()
        .single()
      if (error) throw error
      setAnnouncements((prev) =>
        prev
          .map((item) => (item.id === ann.id ? data : item))
          .sort(
            (a, b) =>
              Number(b.is_pinned) - Number(a.is_pinned) ||
              (b.created_at || '').localeCompare(a.created_at || '')
          )
      )
      handleCancelEditAnnouncement()
      setMessage('Đã cập nhật bài đăng thành công!')
    } catch (err) {
      setMessage('Không cập nhật được bài đăng: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsUpdatingAnnouncement(false)
    }
  }


  async function handleTogglePinAnnouncement(ann) {
    setMessage('')
    const { data, error } = await supabase
      .from('class_announcements')
      .update({ is_pinned: !ann.is_pinned })
      .eq('id', ann.id)
      .select()
      .single()
    if (error) {
      setMessage('Không cập nhật được ghim bài đăng: ' + error.message)
      return
    }
    setAnnouncements((prev) =>
      prev
        .map((item) => (item.id === ann.id ? data : item))
        .sort((a, b) => Number(b.is_pinned) - Number(a.is_pinned) || (b.created_at || '').localeCompare(a.created_at || ''))
    )
  }

  async function handleDeleteAnnouncement(ann) {
    if (!window.confirm(`Xóa bài đăng "${ann.title}"?`)) return
    setMessage('')
    const { error } = await supabase.from('class_announcements').delete().eq('id', ann.id)
    if (error) {
      setMessage('Không xóa được bài đăng: ' + error.message)
      return
    }
    setAnnouncements((prev) => prev.filter((item) => item.id !== ann.id))
    if (editingAnnouncementId === ann.id) handleCancelEditAnnouncement()
    setMessage('Đã xóa bài đăng.')
  }

  async function handleToggleFeedbackResolved(fb) {
    const nextVal = !fb.is_resolved
    setMessage('')
    const { data, error } = await supabase.rpc('set_member_feedback_resolved', {
      p_feedback_id: Number(fb.id),
      p_is_resolved: nextVal,
    })
    if (error) {
      setMessage('Không thể cập nhật trạng thái ý kiến: ' + error.message)
      return
    }
    if (!data?.ok) {
      setMessage(data?.error || 'Không thể cập nhật trạng thái ý kiến.')
      return
    }
    const updatedRow = data.feedback || { ...fb, is_resolved: nextVal }
    setFeedbacks((prev) => prev.map((item) => (item.id === fb.id ? updatedRow : item)))
    setMessage(nextVal ? 'Đã đánh dấu ý kiến là Đã xử lý.' : 'Đã chuyển ý kiến về Chưa xử lý.')
  }

  function handleOpenReplyBox(fb) {
    setReplyingFeedbackId(fb.id)
    setReplyDraftText(fb.teacher_reply || '')
    setMessage('')
  }

  function handleCancelReplyBox() {
    setReplyingFeedbackId(null)
    setReplyDraftText('')
  }

  async function handleSubmitFeedbackReply(e, fb) {
    e.preventDefault()
    const cleanReply = replyDraftText.trim()
    if (!cleanReply) return
    setIsSendingReply(true)
    setMessage('')
    try {
      const { data, error } = await supabase.rpc('reply_member_feedback', {
        p_feedback_id: Number(fb.id),
        p_reply: cleanReply,
      })
      if (error) throw error
      if (!data?.ok) {
        setMessage(data?.error || 'Không gửi được phản hồi.')
        return
      }
      const updatedRow = data.feedback || { ...fb, teacher_reply: cleanReply, is_resolved: true }
      setFeedbacks((prev) => prev.map((item) => (item.id === fb.id ? updatedRow : item)))
      setReplyingFeedbackId(null)
      setReplyDraftText('')
      setMessage('Đã gửi phản hồi tới Phụ huynh / Học sinh!')
    } catch (err) {
      setMessage('Lỗi gửi phản hồi: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSendingReply(false)
    }
  }

  async function handleDeleteFeedback(fb) {
    if (!window.confirm('Bạn có chắc muốn xóa ý kiến này không?')) return
    setMessage('')
    const { data, error } = await supabase.rpc('delete_class_feedback_for_teacher', {
      p_feedback_id: Number(fb.id),
    })
    if (error) {
      setMessage('Không thể xóa ý kiến: ' + error.message)
      return
    }
    if (!data?.ok) {
      setMessage(data?.error || 'Không thể xóa ý kiến.')
      return
    }
    setFeedbacks((prev) => prev.filter((item) => item.id !== fb.id))
    if (replyingFeedbackId === fb.id) {
      setReplyingFeedbackId(null)
      setReplyDraftText('')
    }
    setMessage('Đã xóa ý kiến.')
  }

    async function handleReviewLeaveRequest(reqItem, decision, customNote = '') {
    setReviewingLeaveId(reqItem.id)
    setMessage('')
    try {
      const cleanNote = customNote.trim()
      const defaultNote =
        decision === 'APPROVED'
          ? 'Đã duyệt – tự động khớp điểm danh P'
          : 'Chưa chấp nhận đơn xin phép – vui lòng trao đổi thêm với GVCN.'
      const noteToSend = cleanNote || reqItem.teacher_reply || defaultNote

      const { data, error } = await supabase.rpc('review_leave_request_by_teacher', {
        p_request_id: Number(reqItem.id),
        p_decision: decision,
        p_teacher_note: noteToSend,
      })
      if (error) throw error
      if (!data?.ok) {
        setMessage(data?.error || 'Không xử lý được đơn xin phép.')
        return
      }

      if (cleanNote) {
        await supabase
          .from('leave_requests')
          .update({ teacher_reply: cleanNote })
          .eq('id', reqItem.id)
      }

      const updated = {
        ...(data.request || { ...reqItem, status: decision }),
        teacher_reply: cleanNote || data.request?.teacher_reply || reqItem.teacher_reply || null,
      }
      setLeaveRequests((prev) => prev.map((r) => (r.id === reqItem.id ? updated : r)))

      if (decision === 'APPROVED' && activeClass && students.length > 0) {
        const studentIds = students.map((s) => s.id)
        const { data: attData } = await supabase
          .from('student_attendance_logs').select('*').in('student_id', studentIds)
          .order('attendance_date', { ascending: false }).order('session_label', { ascending: true })
        setAttendanceLogs(attData || [])
      }

      const st = getStudentInfo(reqItem.student_id)
      setMessage(
        decision === 'APPROVED'
          ? `Đã duyệt đơn nghỉ ngày ${formatVNDate(reqItem.leave_date)} (${reqItem.session_label}) của "${st?.full_name || 'HS'}" và tự khớp điểm danh P!`
          : `Đã đánh dấu Không duyệt đơn của "${st?.full_name || 'HS'}"${cleanNote ? ` kèm phản hồi: "${cleanNote}"` : ''}.`
      )
    } catch (err) {
      setMessage('Lỗi duyệt đơn: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setReviewingLeaveId(null)
    }
  }

  function handleOpenLeaveReply(reqItem) {
    if (replyingLeaveId === reqItem.id) {
      setReplyingLeaveId(null)
      setLeaveReplyDraft('')
      return
    }
    setReplyingLeaveId(reqItem.id)
    setLeaveReplyDraft(reqItem.teacher_reply || '')
  }

  async function handleSaveLeaveReply(reqItem) {
    if (!reqItem?.id) return
    const text = leaveReplyDraft.trim()
    if (!text) {
      setMessage('Vui lòng nhập nội dung phản hồi trước khi lưu.')
      return
    }
    setIsSavingLeaveReply(true)
    setMessage('')
    try {
      const { data, error } = await supabase
        .from('leave_requests')
        .update({ teacher_reply: text })
        .eq('id', reqItem.id)
        .select()
        .single()
      if (error) throw error

      const merged = data || { ...reqItem, teacher_reply: text }
      setLeaveRequests((prev) => prev.map((r) => (r.id === reqItem.id ? merged : r)))
      if (viewingLeaveRequest?.id === reqItem.id) {
        setViewingLeaveRequest(merged)
      }
      setReplyingLeaveId(null)
      setLeaveReplyDraft('')
      const st = getStudentInfo(reqItem.student_id)
      setMessage(`Đã lưu phản hồi đơn xin phép của "${st?.full_name || 'HS'}".`)
    } catch (err) {
      setMessage('Không lưu được phản hồi đơn: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSavingLeaveReply(false)
    }
  }

  async function handleClearLeaveReply(reqItem) {
    if (!reqItem?.id) return
    const st = getStudentInfo(reqItem.student_id)
    if (!window.confirm(`Xóa phản hồi của GVCN trên đơn xin phép của "${st?.full_name || 'HS'}"?`)) return

    setIsSavingLeaveReply(true)
    setMessage('')
    try {
      const { data, error } = await supabase
        .from('leave_requests')
        .update({ teacher_reply: null })
        .eq('id', reqItem.id)
        .select()
        .single()
      if (error) throw error

      const merged = data || { ...reqItem, teacher_reply: null }
      setLeaveRequests((prev) => prev.map((r) => (r.id === reqItem.id ? merged : r)))
      if (viewingLeaveRequest?.id === reqItem.id) {
        setViewingLeaveRequest(merged)
      }
      if (replyingLeaveId === reqItem.id) {
        setReplyingLeaveId(null)
        setLeaveReplyDraft('')
      }
      setMessage(`Đã xóa phản hồi đơn xin phép của "${st?.full_name || 'HS'}".`)
    } catch (err) {
      setMessage('Không xóa được phản hồi đơn: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSavingLeaveReply(false)
    }
  }


  async function handleDeleteLeaveRequest(reqItem) {
    if (!reqItem?.id) return
    const st = getStudentInfo(reqItem.student_id)
    const stName = st?.full_name || `HS #${reqItem.student_id}`
    const datePart = reqItem.leave_date ? ` ngày ${formatVNDate(reqItem.leave_date)}` : ''
    if (!window.confirm(`Bạn có chắc chắn muốn xóa đơn xin phép${datePart} của "${stName}" không?`)) return

    setDeletingLeaveId(reqItem.id)
    setMessage('')
    try {
      const { error } = await supabase
        .from('leave_requests')
        .delete()
        .eq('id', reqItem.id)
      if (error) throw error

      setLeaveRequests((prev) => prev.filter((item) => item.id !== reqItem.id))
      if (viewingLeaveRequest?.id === reqItem.id) {
        setViewingLeaveRequest(null)
      }
      setMessage(`Đã xóa đơn xin phép${datePart} của "${stName}".`)
    } catch (err) {
      setMessage('Không thể xóa đơn xin phép: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setDeletingLeaveId(null)
    }
  }

  async function handleResetStudentPassword(student) {
    const defaultPwd = activeClass?.member_password || '123456'
    if (!window.confirm(`Đặt lại mật khẩu đăng nhập của "${student.full_name}" về mật khẩu chung của lớp ("${defaultPwd}")?`)) return
    setResettingStudentId(student.id)
    setMessage('')
    try {
      const { data, error } = await supabase.rpc('reset_student_member_password', {
        p_student_id: Number(student.id),
      })
      if (error) throw error
      if (!data?.ok) {
        setMessage(data?.error || 'Không thể đặt lại mật khẩu.')
        return
      }
      setStudents((prev) =>
        prev.map((s) => (s.id === student.id ? { ...s, member_password: null } : s))
      )
      setMessage(`Đã đặt lại mật khẩu của "${student.full_name}" về mật khẩu chung của lớp ("${defaultPwd}").`)
    } catch (err) {
      setMessage('Lỗi đặt lại mật khẩu: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setResettingStudentId(null)
    }
  }

  async function handleResetLeaderPassword(userId) {
    const leaderName = getProfileLabel(userId)
    if (!window.confirm(`Đặt lại mật khẩu đăng nhập của Ban cán sự "${leaderName}" về mật khẩu chung "123456"?`)) return
    setResettingLeaderUserId(userId)
    setMessage('')
    try {
      const { data, error } = await supabase.rpc('reset_leader_password_by_teacher', {
        p_leader_user_id: userId,
        p_new_password: '123456',
      })
      if (error) throw error
      if (!data?.ok) {
        setMessage(data?.error || 'Không thể đặt lại mật khẩu Ban cán sự.')
        return
      }
      setMessage(`Đã đặt lại mật khẩu của Ban cán sự "${leaderName}" về mặc định "123456".`)
    } catch (err) {
      setMessage('Lỗi đặt lại mật khẩu Ban cán sự: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setResettingLeaderUserId(null)
    }
  }

  async function handleSaveLockDate(nextLockValue = lockDateInput) {
    if (!activeClass) return
    setIsSavingLockDate(true)
    setMessage('')
    const cleanDate = nextLockValue ? nextLockValue.trim() : null
    try {
      const { data, error } = await supabase
        .from('classes').update({ locked_until_date: cleanDate }).eq('id', activeClass.id).select().single()
      if (error) throw error
      setActiveClass(data)
      setLockDateInput(data.locked_until_date || '')
      setAllClasses((prev) => prev.map((c) => (c.id === data.id ? data : c)))
      setMessage(
        cleanDate
          ? `Đã khóa sổ dữ liệu Lớp ${data.name} đến ngày ${formatVNDate(cleanDate)}.`
          : `Đã mở khóa sổ dữ liệu cho Lớp ${data.name}.`
      )
    } catch (err) {
      setMessage('Không thể cập nhật ngày khóa sổ: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSavingLockDate(false)
    }
  }

  async function handleDuplicateAllCriteria() {
    if (!teacherId || criteria.length === 0) return
    if (!window.confirm(`Tạo thêm 1 bản sao cho ${criteria.length} tiêu chí hiện tại?`)) return
    setIsCloningCriteria(true)
    setMessage('')
    try {
      const rows = criteria.map((c) => {
        const copyRow = {
          teacher_id: teacherId,
          criterion_name: c.criterion_name,
          criterion_type: c.criterion_type || (c.points >= 0 ? 'PLUS' : 'MINUS'),
          points: c.points,
          unit: c.unit || 'lần',
          is_active: true,
        }
        if ('category' in c && c.category != null) copyRow.category = c.category
        return copyRow
      })
      const { data, error } = await supabase.from('scoring_criteria').insert(rows).select()
      if (error) throw error
      setCriteria((prev) => [...prev, ...(data || [])])
      setMessage(`Đã sao chép thêm ${data?.length || 0} tiêu chí thành công!`)
    } catch (err) {
      setMessage('Không thể sao chép tiêu chí: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsCloningCriteria(false)
    }
  }

  async function handleRefreshAttendance() {
    if (!activeClass || students.length === 0) return
    setIsRefreshingAttendance(true)
    setMessage('')
    try {
      const studentIds = students.map((s) => s.id)
      const { data: attData, error } = await supabase
        .from('student_attendance_logs').select('*').in('student_id', studentIds)
        .order('attendance_date', { ascending: false }).order('session_label', { ascending: true })
      if (error) throw error
      setAttendanceLogs(attData || [])
      const absentOnlyCount = (attData || []).filter((r) => r.status === 'P' || r.status === 'K').length
      setMessage(`Đã cập nhật dữ liệu điểm danh mới nhất (${absentOnlyCount} lượt vắng toàn kỳ).`)
    } catch (err) {
      setMessage('Không tải lại được dữ liệu điểm danh: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsRefreshingAttendance(false)
    }
  }

  async function handleDeleteAttendanceLog(att) {
    const st = getStudentInfo(att.student_id)
    const stName = st ? st.full_name : `HS #${att.student_id}`
    if (!window.confirm(`Xóa ghi nhận vắng (${att.status}) của "${stName}" ngày ${formatVNDate(att.attendance_date)}?`)) return
    setMessage('')
    const { error } = await supabase.from('student_attendance_logs').delete().eq('id', att.id)
    if (error) {
      setMessage('Không xóa được ghi nhận điểm danh: ' + error.message)
      return
    }
    setAttendanceLogs((prev) => prev.filter((item) => item.id !== att.id))
    setMessage(`Đã xóa ghi nhận vắng của "${stName}".`)
  }

  function handleSelectAttSummaryPreset(preset) {
    setAttSummaryRange(preset)
    if (preset === 'THIS_WEEK') {
      const wk = getCurrentWeekRange()
      setAttStartDate(wk.start); setAttEndDate(wk.end)
    } else if (preset === 'THIS_MONTH') {
      const mo = getCurrentMonthRange()
      setAttStartDate(mo.start); setAttEndDate(mo.end)
    }
  }

  function handleExportAttendanceExcel() {
    const safeClassName = (currentClassName || 'Lop').replace(/[/\\?%*:|"<> ]+/g, '_')
    const wb = XLSX.utils.book_new()
    if (attViewMode === 'SUMMARY') {
      const rows = [
        [`TỔNG HỢP CHUYÊN CẦN (P / K) – LỚP ${currentClassName.toUpperCase()} – NĂM HỌC ${currentSchoolYear}`],
        [`Kỳ tổng hợp: ${attSummaryLabel}`, '', `Ngày xuất: ${new Date().toLocaleDateString('vi-VN')}`],
        [],
        ['STT', 'Họ và tên', 'Tổ', 'Vắng có phép (P)', 'Vắng không phép (K)', 'Tổng lượt vắng', 'Chi tiết ngày & buổi vắng'],
        ...studentAttendanceSummary.map((item, idx) => [
          idx + 1, item.full_name, `Tổ ${item.group_number}`, item.pCount, item.kCount, item.totalAbsent, item.detailText,
        ]),
      ]
      const ws = XLSX.utils.aoa_to_sheet(rows)
      ws['!cols'] = [{ wch: 6 }, { wch: 26 }, { wch: 10 }, { wch: 16 }, { wch: 18 }, { wch: 15 }, { wch: 42 }]
      XLSX.utils.book_append_sheet(wb, ws, 'TongHopChuyenCan')
      const fileName = `Tong_Hop_Chuyen_Can_Lop_${safeClassName}_${attSummaryRange}_${toLocalYMD()}.xlsx`
      XLSX.writeFile(wb, fileName)
      setMessage(`Đã xuất file tổng hợp chuyên cần "${fileName}" thành công!`)
      return
    }
    const rows = [
      [`BÁO CÁO ĐIỂM DANH VẮNG MẶT – LỚP ${currentClassName.toUpperCase()} – NĂM HỌC ${currentSchoolYear}`],
      [`Ngày: ${formatVNDate(attFilterDate)}`, '', `Tổng vắng: ${dailyAttendanceAll.length} lượt (P: ${dailyPCount}, K: ${dailyKCount})`],
      [],
      ['STT', 'Họ và tên', 'Tổ', 'Buổi / Tiết', 'Trạng thái', 'Ký hiệu', 'Người điểm danh'],
      ...displayedAttendanceLogs.map((att, idx) => {
        const st = getStudentInfo(att.student_id)
        const grp = st ? st.group_number : att.group_number
        return [
          idx + 1, st ? st.full_name : `HS #${att.student_id}`, grp ? `Tổ ${grp}` : '',
          att.session_label || 'Buổi sáng', att.status === 'P' ? 'Vắng có phép' : 'Vắng không phép',
          att.status, getProfileLabel(att.recorded_by),
        ]
      }),
    ]
    const ws = XLSX.utils.aoa_to_sheet(rows)
    ws['!cols'] = [{ wch: 6 }, { wch: 26 }, { wch: 10 }, { wch: 15 }, { wch: 18 }, { wch: 10 }, { wch: 22 }]
    XLSX.utils.book_append_sheet(wb, ws, 'DiemDanhVang')
    const fileName = `Diem_Danh_Vang_Lop_${safeClassName}_${attFilterDate || toLocalYMD()}.xlsx`
    XLSX.writeFile(wb, fileName)
    setMessage(`Đã xuất file điểm danh "${fileName}" thành công!`)
  }

  async function handleChangeTeacherPassword(e) {
    e.preventDefault()
    setMessage('')
    if (newTeacherPassword.length < 6) {
      setMessage('Mật khẩu mới của Giáo viên phải có ít nhất 6 ký tự.')
      return
    }
    if (newTeacherPassword !== confirmTeacherPassword) {
      setMessage('Hai mật khẩu mới chưa trùng khớp. Vui lòng nhập lại.')
      return
    }
    setIsUpdatingTeacherPassword(true)
    try {
      const { error } = await supabase.auth.updateUser({ password: newTeacherPassword })
      if (error) throw error
      setNewTeacherPassword(''); setConfirmTeacherPassword(''); setShowTeacherPasswordBox(false)
      setMessage('Đã đổi mật khẩu tài khoản Giáo viên thành công!')
    } catch (err) {
      setMessage('Không thể đổi mật khẩu: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsUpdatingTeacherPassword(false)
    }
  }

  async function handleCopyClassLink(cls = activeClass) {
    if (!cls?.class_code) return
    const shareUrl = `${window.location.origin}/?lop=${cls.class_code}`
    try {
      await navigator.clipboard.writeText(shareUrl)
      setMessage(`Đã sao chép link Lớp ${cls.name} (${shareUrl}) và Mã lớp "${cls.class_code}".`)
    } catch {
      setMessage(`Link lớp: ${shareUrl} | Mã lớp: ${cls.class_code}`)
    }
  }

  async function handleSaveMemberPassword(e) {
    e.preventDefault()
    if (!activeClass) return
    const cleanPwd = memberPasswordInput.trim()
    if (cleanPwd.length < 4) {
      setMessage('Mật khẩu chung cho thành viên nên có ít nhất 4 ký tự.')
      return
    }
    setIsSavingMemberPassword(true)
    setMessage('')
    try {
      const { data, error } = await supabase
        .from('classes').update({ member_password: cleanPwd }).eq('id', activeClass.id).select().single()
      if (error) throw error
      setActiveClass(data)
      setAllClasses((prev) => prev.map((c) => (c.id === data.id ? data : c)))
      setMemberPasswordInput(data.member_password || cleanPwd)
      setMessage(`Đã lưu mật khẩu chung Cổng Thành viên Lớp ${data.name} thành: "${cleanPwd}".`)
    } catch (err) {
      setMessage('Không thể lưu mật khẩu chung: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSavingMemberPassword(false)
    }
  }

  async function handleCreateClass(e) {
    e.preventDefault()
    if (!teacherId) return
    const yearValue = newClassYear === 'CUSTOM' ? customNewYear.trim() : newClassYear.trim()
    const numClean = String(newClassNumber).replace(/[^\d]/g, '')
    if (!yearValue) {
      setMessage('Vui lòng chọn hoặc nhập năm học (VD: 2027-2028).')
      return
    }
    if (!numClean || Number(numClean) <= 0) {
      setMessage('Vui lòng nhập số lớp hợp lệ (VD: 1, 2, 3...).')
      return
    }
    const formattedName = `${newClassGrade}/${Number(numClean)}`
    const duplicated = allClasses.some(
      (c) => (c.school_year || '').trim() === yearValue && (c.name || '').trim().toLowerCase() === formattedName.toLowerCase()
    )
    if (duplicated) {
      setMessage(`Lớp ${formattedName} trong năm học ${yearValue} đã tồn tại.`)
      return
    }
    setIsCreatingClass(true)
    setMessage('')
    try {
      const newCode = generateClassCode(formattedName)
      const payload = {
        teacher_id: teacherId, name: formattedName, school_year: yearValue,
        groups_count: Number(newClassGroups) || 4, member_password: '123456',
        class_code: newCode, is_active: false,
      }
      if (allClasses.length > 0 && 'created_at' in allClasses[0]) payload.created_at = new Date().toISOString()
      const { data: inserted, error: insertErr } = await supabase.from('classes').insert([payload]).select().single()
      if (insertErr) throw insertErr

      if (activateNewClass || allClasses.length === 0) {
        const { error: offErr } = await supabase.from('classes').update({ is_active: false }).eq('teacher_id', teacherId).neq('id', inserted.id)
        if (offErr) throw offErr
        const { error: onErr } = await supabase.from('classes').update({ is_active: true }).eq('id', inserted.id)
        if (onErr) throw onErr
        setMessage(`Đã tạo Lớp ${formattedName} (Năm học ${yearValue} · Mã lớp: ${inserted.class_code}) và chuyển sang làm lớp hiện tại!`)
        await loadInitialData(true)
      } else {
        setAllClasses((prev) => [...prev, inserted].sort((a, b) => (b.school_year || '').localeCompare(a.school_year || '') || (a.name || '').localeCompare(b.name || '')))
        setMessage(`Đã tạo Lớp ${formattedName} (Năm học ${yearValue} · Mã lớp: ${inserted.class_code}) thành công!`)
      }
      setCustomNewYear('')
    } catch (err) {
      setMessage('Không thể tạo lớp mới: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsCreatingClass(false)
    }
  }

  async function handleActivateClass(cls) {
    if (!teacherId || (activeClass && cls.id === activeClass.id)) return
    setIsSwitchingClass(true)
    setMessage('')
    try {
      const { error: offErr } = await supabase.from('classes').update({ is_active: false }).eq('teacher_id', teacherId).neq('id', cls.id)
      if (offErr) throw offErr
      const { error: onErr } = await supabase.from('classes').update({ is_active: true }).eq('id', cls.id)
      if (onErr) throw onErr
      setMessage(`Đã chuyển sang Lớp ${cls.name} (Năm học ${cls.school_year || '2026-2027'}).`)
      await loadInitialData(true)
    } catch (err) {
      setMessage('Không thể chuyển lớp: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSwitchingClass(false)
    }
  }

  function handleStartEditClass(cls) {
    const parts = parseClassNameParts(cls.name)
    setEditingClassId(cls.id)
    setEditClassYear(cls.school_year || '2026-2027')
    setEditClassGrade(parts.grade)
    setEditClassNumber(parts.num)
    setEditClassGroups(cls.groups_count || 4)
    setEditClassCode(cls.class_code || generateClassCode(cls.name))
  }

  async function handleSaveEditClass(e) {
    e.preventDefault()
    if (!editingClassId) return
    const yearClean = editClassYear.trim()
    const numClean = String(editClassNumber).replace(/[^\d]/g, '')
    const codeClean = editClassCode.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '')
    if (!yearClean || !numClean || Number(numClean) <= 0) {
      setMessage('Vui lòng nhập đầy đủ năm học và số lớp hợp lệ.')
      return
    }
    if (codeClean.length < 4) {
      setMessage('Mã lớp phải có ít nhất 4 ký tự chữ hoặc số.')
      return
    }
    const updatedName = `${editClassGrade}/${Number(numClean)}`
    const duplicated = allClasses.some(
      (c) => c.id !== editingClassId && (c.school_year || '').trim() === yearClean && (c.name || '').trim().toLowerCase() === updatedName.toLowerCase()
    )
    if (duplicated) {
      setMessage(`Lớp ${updatedName} trong năm học ${yearClean} đã tồn tại.`)
      return
    }
    setIsUpdatingClass(true)
    setMessage('')
    try {
      const { data, error } = await supabase
        .from('classes').update({ name: updatedName, school_year: yearClean, groups_count: Number(editClassGroups) || 4, class_code: codeClean })
        .eq('id', editingClassId).select().single()
      if (error) {
        if (error.code === '23505') throw new Error(`Mã lớp "${codeClean}" đã có lớp khác sử dụng.`)
        throw error
      }
      setAllClasses((prev) => prev.map((c) => (c.id === editingClassId ? data : c)).sort((a, b) => (b.school_year || '').localeCompare(a.school_year || '') || (a.name || '').localeCompare(b.name || '')))
      if (activeClass && activeClass.id === editingClassId) {
        setActiveClass(data)
        if (onActiveClassChange) onActiveClassChange(data)
      }
      setEditingClassId(null)
      setMessage(`Đã cập nhật thành Lớp ${data.name} (Năm học ${data.school_year} · Mã lớp: ${data.class_code}).`)
    } catch (err) {
      setMessage('Không thể cập nhật thông tin lớp: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsUpdatingClass(false)
    }
  }

  async function handleDeleteClass(cls) {
    if (cls.is_active && allClasses.length > 1) {
      setMessage('Không thể xóa lớp đang hoạt động. Hãy chuyển sang lớp khác trước khi xóa.')
      return
    }
    if (!window.confirm(`Bạn có chắc muốn xóa Lớp ${cls.name} (Năm học ${cls.school_year || ''}) không?`)) return
    setMessage('')
    const { error } = await supabase.from('classes').delete().eq('id', cls.id)
    if (error) {
      setMessage(
        error.code === '23503' || (error.message && error.message.includes('foreign key'))
          ? `Không thể xóa Lớp ${cls.name} vì lớp này đang có danh sách học sinh hoặc dữ liệu chấm điểm.`
          : 'Không thể xóa lớp: ' + error.message
      )
      return
    }
    const remaining = allClasses.filter((c) => c.id !== cls.id)
    setAllClasses(remaining)
    if (activeClass?.id === cls.id) {
      setActiveClass(null)
      if (onActiveClassChange) onActiveClassChange(null)
    }
    setMessage(`Đã xóa Lớp ${cls.name}.`)
  }

  async function handleAddStudent(e) {
    e.preventDefault()
    if (!activeClass || !fullName.trim()) return
    setIsSaving(true)
    setMessage('')
    try {
      const { data, error } = await supabase.from('students').insert([{
        class_id: activeClass.id, student_code: studentCode.trim() || `HS${Date.now().toString().slice(-4)}`,
        full_name: fullName.trim(), gender, group_number: Number(groupNumber),
        group_role: groupRole || 'Thành viên', is_active: true, created_at: new Date().toISOString(),
      }]).select().single()
      if (error) throw error
      setStudents((prev) => [...prev, data].sort((a, b) => a.group_number - b.group_number || a.full_name.localeCompare(b.full_name)))
      setFullName(''); setStudentCode(''); setGroupRole('Thành viên')
      setMessage(`Đã thêm học sinh "${data.full_name}" vào Tổ ${data.group_number}.`)
    } catch (err) {
      setMessage('Lỗi khi thêm học sinh: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSaving(false)
    }
  }

  async function handleUpdateStudentField(student, field, value) {
    if (student[field] === value) return
    setMessage('')
    const { data, error } = await supabase.from('students').update({ [field]: value }).eq('id', student.id).select().single()
    if (error) {
      setMessage('Không thể cập nhật thông tin học sinh: ' + error.message)
      return
    }
    setStudents((prev) => prev.map((s) => (s.id === student.id ? data : s)).sort((a, b) => a.group_number - b.group_number || a.full_name.localeCompare(b.full_name)))
    const labelMap = { gender: `giới tính thành "${value}"`, group_number: `sang Tổ ${value}`, group_role: `vai trò thành "${value}"` }
    setMessage(`Đã cập nhật ${labelMap[field] || 'thông tin'} cho "${student.full_name}".`)
  }

  function normalizeStudentRow(cols, fallbackGroup, maxGroups) {
    const rawName = String(cols[0] ?? '').trim()
    if (!rawName) return null
    const lowerName = rawName.toLowerCase()
    if (lowerName === 'họ và tên' || lowerName === 'họ tên' || lowerName === 'full_name') return null
    const rawGender = String(cols[1] ?? '').trim().toLowerCase()
    const parsedGender = rawGender.includes('nữ') || rawGender === 'nu' ? 'Nữ' : 'Nam'
    const rawGroup = String(cols[2] ?? '').replace(/[^\d]/g, '')
    let parsedGroup = rawGroup ? Number(rawGroup) : Number(fallbackGroup)
    if (!parsedGroup || parsedGroup < 1 || parsedGroup > maxGroups) parsedGroup = Number(fallbackGroup)
    const parsedRole = String(cols[3] ?? '').trim() || 'Thành viên'
    const parsedCode = String(cols[4] ?? '').trim()
    return { full_name: rawName, gender: parsedGender, group_number: parsedGroup, group_role: parsedRole, student_code: parsedCode }
  }

  function handleParsePaste(text, fallbackGroup = defaultBulkGroup) {
    setPasteText(text)
    const maxGroups = activeClass?.groups_count || 4
    const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '')
    const parsed = []
    for (const line of lines) {
      const cols = line.includes('\t') ? line.split('\t') : line.includes(';') ? line.split(';') : line.split(',')
      const item = normalizeStudentRow(cols, fallbackGroup, maxGroups)
      if (item) parsed.push(item)
    }
    setBulkPreview(parsed)
  }

  function handleExcelUpload(e) {
    const file = e.target.files?.[0]
    if (!file) return
    const maxGroups = activeClass?.groups_count || 4
    const reader = new FileReader()
    reader.onload = (evt) => {
      try {
        const data = new Uint8Array(evt.target.result)
        const workbook = XLSX.read(data, { type: 'array' })
        const firstSheet = workbook.Sheets[workbook.SheetNames[0]]
        const rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1 })
        const parsed = []
        for (const row of rows) {
          if (!Array.isArray(row) || row.length === 0) continue
          const item = normalizeStudentRow(row, defaultBulkGroup, maxGroups)
          if (item) parsed.push(item)
        }
        setBulkPreview(parsed)
        setMessage(`Đã đọc được ${parsed.length} học sinh từ file "${file.name}".`)
      } catch (err) {
        setMessage('Không đọc được file Excel: ' + (err.message || 'File không hợp lệ.'))
      }
    }
    reader.readAsArrayBuffer(file)
    e.target.value = ''
  }

  function handleDownloadTemplate() {
    const sampleData = [
      ['Họ và tên', 'Giới tính', 'Tổ', 'Vai trò', 'Mã HS'],
      ['Nguyễn Văn An', 'Nam', 1, 'Tổ trưởng', ''],
      ['Trần Thị Bình', 'Nữ', 1, 'Tổ phó', ''],
      ['Lê Hoàng Cường', 'Nam', 2, 'Thành viên', ''],
    ]
    const ws = XLSX.utils.aoa_to_sheet(sampleData)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'DanhSachHocSinh')
    XLSX.writeFile(wb, 'Mau_Danh_Sach_Hoc_Sinh.xlsx')
  }

  async function handleSaveBulkStudents() {
    if (!activeClass || bulkPreview.length === 0) return
    setIsBulkSaving(true)
    setMessage('')
    const now = new Date().toISOString()
    const baseCode = Date.now().toString().slice(-4)
    const payload = bulkPreview.map((st, idx) => ({
      class_id: activeClass.id, student_code: st.student_code || `HS${baseCode}${String(idx + 1).padStart(2, '0')}`,
      full_name: st.full_name, gender: st.gender, group_number: st.group_number,
      group_role: st.group_role, is_active: true, created_at: now,
    }))
    try {
      const { data, error } = await supabase.from('students').insert(payload).select()
      if (error) throw error
      setStudents((prev) => [...prev, ...(data || [])].sort((a, b) => a.group_number - b.group_number || a.full_name.localeCompare(b.full_name)))
      setBulkPreview([]); setPasteText(''); setShowBulkImport(false)
      setMessage(`Đã nhập thành công ${data?.length || 0} học sinh vào lớp!`)
    } catch (err) {
      setMessage('Lỗi khi nhập danh sách: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsBulkSaving(false)
    }
  }

  async function handleDeleteStudent(student) {
    if (!window.confirm(`Bạn có chắc muốn xóa học sinh "${student.full_name}" không?`)) return
    setMessage('')
    const { error } = await supabase.from('students').delete().eq('id', student.id)
    if (error) {
      setMessage('Không thể xóa học sinh: ' + error.message)
      return
    }
    setStudents((prev) => prev.filter((s) => s.id !== student.id))
    setSelectedStudentIds((prev) => prev.filter((id) => id !== student.id))
    setScoreLogs((prev) => prev.filter((l) => l.student_id !== student.id))
    setAttendanceLogs((prev) => prev.filter((a) => a.student_id !== student.id))
    setMessage(`Đã xóa học sinh "${student.full_name}".`)
  }

  function handleToggleSelectStudent(studentId) {
    setSelectedStudentIds((prev) => prev.includes(studentId) ? prev.filter((id) => id !== studentId) : [...prev, studentId])
  }

  function handleToggleSelectAllFiltered() {
    const visibleIds = filteredStudents.map((s) => s.id)
    if (visibleIds.length === 0) return
    const allSelected = visibleIds.every((id) => selectedStudentIds.includes(id))
    setSelectedStudentIds((prev) => allSelected ? prev.filter((id) => !visibleIds.includes(id)) : Array.from(new Set([...prev, ...visibleIds])))
  }

  async function handleBulkDeleteStudents() {
    if (selectedStudentIds.length === 0) return
    const count = selectedStudentIds.length
    if (!window.confirm(`Bạn có chắc muốn xóa ${count} học sinh đã chọn không?`)) return
    setIsBulkDeleting(true)
    setMessage('')
    try {
      const { error } = await supabase.from('students').delete().in('id', selectedStudentIds)
      if (error) throw error
      const deletedSet = new Set(selectedStudentIds)
      setStudents((prev) => prev.filter((s) => !deletedSet.has(s.id)))
      setScoreLogs((prev) => prev.filter((l) => !deletedSet.has(l.student_id)))
      setAttendanceLogs((prev) => prev.filter((a) => !deletedSet.has(a.student_id)))
      setSelectedStudentIds([])
      setMessage(`Đã xóa thành công ${count} học sinh.`)
    } catch (err) {
      setMessage('Không thể xóa các học sinh đã chọn: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsBulkDeleting(false)
    }
  }

  async function handleAddCriteria(e) {
    e.preventDefault()
    if (!newCriterionName.trim() || !teacherId) return
    const absPoints = Math.abs(Number(newCriterionPoints) || 0)
    if (absPoints <= 0) {
      setMessage('Số điểm phải lớn hơn 0.')
      return
    }
    const signedPoints = newCriterionType === 'MINUS' ? -absPoints : absPoints
    setIsAddingCriterion(true)
    setMessage('')
    try {
      const templateRow = criteria.find((c) => (signedPoints >= 0 ? c.points >= 0 : c.points < 0)) || criteria[0]
      const payload = {
        teacher_id: teacherId, criterion_name: newCriterionName.trim(),
        criterion_type: templateRow?.criterion_type || (signedPoints >= 0 ? 'PLUS' : 'MINUS'),
        points: signedPoints, unit: newCriterionUnit.trim() || 'lần', is_active: true,
      }
      if (templateRow) {
        if ('category' in templateRow && templateRow.category != null) payload.category = templateRow.category
        if ('created_at' in templateRow) payload.created_at = new Date().toISOString()
      }
      const { data, error } = await supabase.from('scoring_criteria').insert([payload]).select().single()
      if (error) throw error
      setCriteria((prev) => [...prev, data])
      setNewCriterionName(''); setNewCriterionPoints(2); setNewCriterionUnit('lần')
      setMessage(`Đã thêm tiêu chí "${data.criterion_name}" (${data.points > 0 ? '+' + data.points : data.points} điểm).`)
    } catch (err) {
      setMessage('Không thể thêm tiêu chí: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsAddingCriterion(false)
    }
  }

  async function handleToggleCriteria(item) {
    const { error } = await supabase.from('scoring_criteria').update({ is_active: !item.is_active }).eq('id', item.id)
    if (error) {
      setMessage('Không thể cập nhật tiêu chí: ' + error.message)
      return
    }
    setCriteria((prev) => prev.map((c) => (c.id === item.id ? { ...c, is_active: !c.is_active } : c)))
  }

  async function handleDeleteCriteria(item) {
    if (!window.confirm(`Bạn có chắc muốn xóa tiêu chí "${item.criterion_name}" không?`)) return
    setMessage('')
    const { error } = await supabase.from('scoring_criteria').delete().eq('id', item.id)
    if (error) {
      setMessage(
        error.code === '23503' || (error.message && error.message.includes('foreign key'))
          ? `Không thể xóa "${item.criterion_name}" vì tiêu chí này đã có dữ liệu chấm điểm. Hãy bấm "Đang dùng" để chuyển sang "Đã tắt".`
          : 'Không thể xóa tiêu chí: ' + error.message
      )
      return
    }
    setCriteria((prev) => prev.filter((c) => c.id !== item.id))
    setMessage(`Đã xóa tiêu chí "${item.criterion_name}".`)
  }

  async function handleCreateLeaderAccount(e) {
    e.preventDefault()
    if (!activeClass || !newLeaderName.trim() || !newLeaderPassword.trim()) return
    if (newLeaderPassword.trim().length < 6) {
      setMessage('Mật khẩu phải có ít nhất 6 ký tự.')
      return
    }
    const internalEmail = leaderToInternalEmail(newLeaderName, activeClass.class_code)
    if (internalEmail.startsWith('@') || internalEmail.startsWith('.')) {
      setMessage('Họ và tên không hợp lệ, vui lòng nhập chữ cái.')
      return
    }
    setIsCreatingLeader(true)
    setMessage('')
    try {
      const tempSupabase = createClient(supabase.supabaseUrl, supabase.supabaseKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
      const { data: signUpData, error: signUpErr } = await tempSupabase.auth.signUp({
        email: internalEmail, password: newLeaderPassword.trim(),
        options: { data: { full_name: newLeaderName.trim(), role: 'GROUP_LEADER', created_by: teacherId } },
      })
      if (signUpErr) throw signUpErr
      const newUserId = signUpData?.user?.id
      if (!newUserId) throw new Error('Không tạo được tài khoản.')

      const { data: profileRow, error: profileErr } = await supabase.from('profiles').upsert({
        id: newUserId, full_name: newLeaderName.trim(), email: internalEmail,
        role: 'GROUP_LEADER', is_active: true, created_by: teacherId,
      }, { onConflict: 'id' }).select().single()
      if (profileErr) throw profileErr

      const { data: assignRow, error: assignErr } = await supabase.from('grading_assignments').insert([{
        class_id: activeClass.id, user_id: newUserId, assigned_group: Number(newLeaderGroup),
        status: 'ACTIVE', created_at: new Date().toISOString(),
      }]).select().single()
      if (assignErr) throw assignErr

      setAllProfiles((prev) => [...prev.filter((p) => p.id !== newUserId), profileRow])
      setProfiles((prev) => [...prev.filter((p) => p.id !== newUserId), profileRow])
      setAssignments((prev) => [...prev, assignRow])
      if (!selectedLeaderId) setSelectedLeaderId(newUserId)
      setMessage(`Đã tạo tài khoản Tổ trưởng "${newLeaderName.trim()}" chấm Tổ ${newLeaderGroup}.`)
      setNewLeaderName(''); setNewLeaderPassword('123456')
    } catch (err) {
      setMessage('Không tạo được tài khoản: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsCreatingLeader(false)
    }
  }

  async function handleAssignLeader(e) {
    e.preventDefault()
    if (!activeClass || !selectedLeaderId) return
    setIsAssignSaving(true)
    setMessage('')
    try {
      const existing = assignments.find((a) => a.user_id === selectedLeaderId)
      if (existing) {
        const { data, error } = await supabase.from('grading_assignments').update({ assigned_group: Number(assignGroupNumber) }).eq('id', existing.id).select().single()
        if (error) throw error
        setAssignments((prev) => prev.map((a) => (a.id === existing.id ? data : a)))
        setMessage(`Đã đổi phân công sang chấm điểm cho Tổ ${assignGroupNumber}.`)
      } else {
        const { data, error } = await supabase.from('grading_assignments').insert([{
          class_id: activeClass.id, user_id: selectedLeaderId, assigned_group: Number(assignGroupNumber),
          status: 'ACTIVE', created_at: new Date().toISOString(),
        }]).select().single()
        if (error) throw error
        setAssignments((prev) => [...prev, data])
        setMessage(`Đã phân công chấm điểm cho Tổ ${assignGroupNumber} thành công!`)
      }
    } catch (err) {
      setMessage('Lỗi phân công: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsAssignSaving(false)
    }
  }

  async function handleChangeAssignedGroup(assignment, newGroup) {
    setMessage('')
    const { data, error } = await supabase.from('grading_assignments').update({ assigned_group: Number(newGroup) }).eq('id', assignment.id).select().single()
    if (error) {
      setMessage('Không thể đổi tổ: ' + error.message)
      return
    }
    setAssignments((prev) => prev.map((a) => (a.id === assignment.id ? data : a)))
    setMessage(`Đã chuyển "${getProfileLabel(assignment.user_id)}" sang chấm điểm cho Tổ ${newGroup}.`)
  }

     async function handleRotateCrossGrading() {
    if (assignments.length === 0 || groupCount < 2) return
    setIsRotatingAssignments(true)
    setMessage('')
    try {
      const ordered = [...assignments].sort((a, b) => {
        const stA = getStudentByProfile(a.user_id)
        const stB = getStudentByProfile(b.user_id)
        const ownA = stA ? Number(stA.group_number) : 999
        const ownB = stB ? Number(stB.group_number) : 999
        return ownA !== ownB ? ownA - ownB : getProfileLabel(a.user_id).localeCompare(getProfileLabel(b.user_id))
      })

      // Dãy cơ sở: mỗi tổ chấm chính tổ mình (1, 2, 3, 4...)
      const baseCycle = ordered.map((a, idx) => {
        const st = getStudentByProfile(a.user_id)
        const ownGroup = st ? Number(st.group_number) : (idx % groupCount) + 1
        return ownGroup >= 1 && ownGroup <= groupCount ? ownGroup : (idx % groupCount) + 1
      })

      const currentTargets = ordered.map((a) => Number(a.assigned_group))
      const cycleLength = ordered.length

      // Tìm xem trạng thái hiện tại đang ở bước xoay nào (0 = tự chấm ban đầu, 1..cycleLength-1 = các bước xoay)
      let currentStep = 0
      for (let s = 0; s < cycleLength; s++) {
        const candidate = baseCycle.map((_, idx) => baseCycle[(idx + s) % cycleLength])
        if (candidate.every((val, i) => val === currentTargets[i])) {
          currentStep = s
          break
        }
      }

      // Mỗi lần bấm tiến thêm 1 bước; sau đủ chu kỳ sẽ quay về bước 0 (mỗi tổ tự chấm tổ mình)
      const nextStep = (currentStep + 1) % cycleLength
      const nextTargets = baseCycle.map((_, idx) => baseCycle[(idx + nextStep) % cycleLength])

      const updates = ordered.map((a, idx) => ({
        id: a.id,
        assigned_group: nextTargets[idx],
      }))

      const results = await Promise.all(
        updates.map((u) =>
          supabase
            .from('grading_assignments')
            .update({ assigned_group: u.assigned_group })
            .eq('id', u.id)
            .select()
            .single()
        )
      )
      const firstError = results.find((r) => r.error)?.error
      if (firstError) throw firstError

      const updatedMap = new Map(results.map((r) => [r.data.id, r.data]))
      setAssignments((prev) => prev.map((a) => updatedMap.get(a.id) || a))

      if (nextStep === 0) {
        setMessage('Đã hoàn tất 1 chu kỳ xoay vòng — quay về trạng thái ban đầu (mỗi tổ tự chấm tổ mình)!')
      } else {
        setMessage(`Đã xoay vòng chấm chéo (Bước ${nextStep}/${cycleLength - 1} chấm chéo, sau đó về ban đầu).`)
      }
    } catch (err) {
      setMessage('Không thể xoay vòng chấm chéo: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsRotatingAssignments(false)
    }
  }





  async function handleRevokeAssignment(assignment) {
    if (!window.confirm('Bạn có chắc muốn thu hồi quyền chấm điểm của tài khoản này không?')) return
    setMessage('')
    const { error } = await supabase.from('grading_assignments').update({ revoked_at: new Date().toISOString(), status: 'REVOKED' }).eq('id', assignment.id)
    if (error) {
      setMessage('Không thể thu hồi quyền: ' + error.message)
      return
    }
    setAssignments((prev) => prev.filter((a) => a.id !== assignment.id))
    setMessage('Đã thu hồi quyền chấm điểm.')
  }

  function handleStartEditLog(log) {
    setEditingLogId(log.id)
    setEditLogStudentId(String(log.student_id))
    setEditLogCriterionId(String(log.criterion_id))
    setEditLogQuantity(log.quantity)
    setEditLogDate(log.score_date)
    setEditLogNote(log.note || '')
    setMessage('Đang chỉnh sửa lượt chấm điểm.')
    setTimeout(() => editLogFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50)
  }

  function handleCancelEditLog() {
    setEditingLogId(null)
    setMessage('')
  }

  async function handleUpdateLog(e) {
    e.preventDefault()
    if (!editingLogId || !editLogStudentId || !editLogCriterionId) return
    const criterion = criteria.find((c) => String(c.id) === String(editLogCriterionId))
    if (!criterion) return
    setIsUpdatingLog(true)
    setMessage('')
    const qty = Math.max(1, Number(editLogQuantity) || 1)
    const totalPoints = qty * criterion.points
    const st = students.find((s) => String(s.id) === String(editLogStudentId))
    try {
      const { data, error } = await supabase.from('student_score_logs').update({
        student_id: Number(editLogStudentId), criterion_id: Number(editLogCriterionId),
        score_date: editLogDate, quantity: qty, points_per_unit: criterion.points,
        note: editLogNote.trim() || null,
      }).eq('id', editingLogId).select().single()
      if (error) throw error
      setScoreLogs((prev) => prev.map((item) => (item.id === editingLogId ? data : item)))
      setEditingLogId(null)
      setMessage(`Đã cập nhật lượt chấm thành ${totalPoints > 0 ? '+' + totalPoints : totalPoints} điểm cho "${st?.full_name || 'học sinh'}".`)
    } catch (err) {
      setMessage('Không cập nhật được lượt chấm: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsUpdatingLog(false)
    }
  }

  async function handleDeleteLog(log) {
    const st = students.find((s) => s.id === log.student_id)
    const stName = st ? st.full_name : `HS #${log.student_id}`
    if (!window.confirm(`Bạn có chắc muốn xóa lượt chấm điểm của "${stName}" ngày ${log.score_date} không?`)) return
    setMessage('')
    try {
      const { error } = await supabase.from('student_score_logs').delete().eq('id', log.id)
      if (error) throw error
      setScoreLogs((prev) => prev.filter((item) => item.id !== log.id))
      if (editingLogId === log.id) setEditingLogId(null)
      setMessage(`Đã xóa lượt chấm điểm của "${stName}".`)
    } catch (err) {
      setMessage('Không xóa được lượt chấm: ' + (err.message || 'Vui lòng thử lại.'))
    }
  }

  function handleSelectPresetTime(preset) {
    setTimeFilter(preset)
    if (preset === 'TODAY') {
      const today = toLocalYMD()
      setCustomStartDate(today); setCustomEndDate(today)
    } else if (preset === 'THIS_WEEK') {
      const wk = getCurrentWeekRange()
      setCustomStartDate(wk.start); setCustomEndDate(wk.end)
    } else if (preset === 'THIS_MONTH') {
      const mo = getCurrentMonthRange()
      setCustomStartDate(mo.start); setCustomEndDate(mo.end)
    }
  }

  function getProfileLabel(userId) {
    const p = allProfiles.find((item) => item.id === userId)
    if (!p) return 'Ban cán sự'
    if (p.role === 'ADMIN') return p.full_name || 'Giáo viên'
    return p.full_name || p.email || 'Ban cán sự'
  }

  function getStudentByProfile(userId) {
    const p = allProfiles.find((item) => item.id === userId)
    if (!p || !p.full_name) return null
    const target = p.full_name.trim().toLowerCase()
    return students.find((s) => s.full_name.trim().toLowerCase() === target) || null
  }

  function getStudentInfo(studentId) {
    return students.find((s) => s.id === studentId)
  }

  function getCriterionName(criterionId) {
    const cr = criteria.find((c) => c.id === criterionId)
    return cr ? cr.criterion_name : `Tiêu chí #${criterionId}`
  }

  const groupCount = activeClass?.groups_count || 4
  const currentClassName = activeClass?.name || ''
  const currentSchoolYear = activeClass?.school_year || '2026-2027'
  const currentClassCode = activeClass?.class_code || ''
  const currentLockedDate = activeClass?.locked_until_date || ''

  const previewNewClassName = `${newClassGrade}/${String(newClassNumber).replace(/[^\d]/g, '') || '?'}`

  const todayStr = toLocalYMD()
  const prevSchoolDayStr = getPreviousSchoolDayYMD()
  const weekRange = getCurrentWeekRange()
  const monthRange = getCurrentMonthRange()

  const normalizeDateKey = (val) => {
    if (!val) return ''
    const s = String(val).trim()
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10)
    const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/)
    if (m) return `${m[3]}-${m[2]}-${m[1]}`
    return s.slice(0, 10)
  }

  const targetKey = normalizeDateKey(checkUpdateDate) || todayStr

  const absentOnlyLogs = attendanceLogs.filter((a) => a.status === 'P' || a.status === 'K')
  const groupUpdateStatuses = Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => {
    const ownLeaderUserIds = assignments
      .filter((a) => {
        const st = getStudentByProfile(a.user_id)
        return st ? Number(st.group_number) === num : Number(a.assigned_group) === num
      })
      .map((a) => a.user_id)

    const assignedCrossGroup =
      assignments.find((a) => ownLeaderUserIds.includes(a.user_id))?.assigned_group ?? num

    const groupAssignments =
      ownLeaderUserIds.length > 0
        ? assignments.filter((a) => ownLeaderUserIds.includes(a.user_id))
        : assignments.filter((a) => Number(a.assigned_group) === num)

    const leaderNames = groupAssignments.map((a) => getProfileLabel(a.user_id))

    const groupScoreCount = scoreLogs.filter((l) => {
      if (!l) return false
      const logKey = normalizeDateKey(l.score_date || l.date || l.created_at)
      if (!logKey || logKey !== targetKey) return false
      if (ownLeaderUserIds.length > 0 && l.graded_by && ownLeaderUserIds.includes(l.graded_by)) {
        return true
      }
      const st = getStudentInfo(l.student_id)
      const grp = st ? st.group_number : l.group_number
      return Number(grp) === Number(assignedCrossGroup)
    }).length

    const groupAttRows = attendanceLogs.filter((a) => {
      if (!a) return false
      const attKey = normalizeDateKey(a.attendance_date || a.date || a.created_at)
      if (!attKey || attKey !== targetKey) return false
      if (ownLeaderUserIds.length > 0 && a.recorded_by && ownLeaderUserIds.includes(a.recorded_by)) {
        return true
      }
      const st = getStudentInfo(a.student_id)
      const grp = st ? st.group_number : a.group_number
      return Number(grp) === num
    })

    const hasConfirmedSession = ['Buổi sáng', 'Buổi chiều', 'Tiết 1', 'Tiết 2', 'Tiết 3', 'Tiết 4', 'Tiết 5'].some(
      (sess) =>
        typeof window !== 'undefined' &&
        window.localStorage.getItem(
          `lhhp_att_done_${activeClass?.id || 'cls'}_${num}_${targetKey}_${sess}`
        ) === '1'
    )

    const hasAttendanceUpdated = groupAttRows.length > 0 || hasConfirmedSession
    const hasScoreUpdated = groupScoreCount > 0

    return {
      groupNumber: num,
      assignedCrossGroup,
      leaderNames,
      groupScoreCount,
      attendanceCount: groupAttRows.length,
      hasAttendanceUpdated,
      hasScoreUpdated,
      isComplete: hasAttendanceUpdated && hasScoreUpdated,
    }
  })
  const incompleteGroups = groupUpdateStatuses.filter((g) => !g.isComplete)
  const isClassOffOnTargetDate = classOffDays.includes(targetKey)

  async function handleCopyMissingGroupReminder() {
    if (incompleteGroups.length === 0) return
    const text = [
      `NHẮC CẬP NHẬT DỮ LIỆU LỚP ${currentClassName} – NGÀY ${formatVNDate(targetKey)}:`,
      ...incompleteGroups.map((g) => {
        const leaderText = g.leaderNames.length > 0 ? ` (${g.leaderNames.join(', ')})` : ''
        const missingParts = []
        if (!g.hasAttendanceUpdated) missingParts.push('Điểm danh / Đủ mặt')
        if (!g.hasScoreUpdated) missingParts.push('Chấm điểm thi đua')
        return `• Tổ ${g.groupNumber}${leaderText}: Chưa cập nhật ${missingParts.join(' & ')}`
      }),
      `Các tổ trưởng phụ trách vui lòng đăng nhập web Lớp Học Hạnh Phúc cập nhật bổ sung nhé!`,
    ].join('\n')
    try {
      await navigator.clipboard.writeText(text)
      setMessage(`Đã sao chép lời nhắc các tổ chưa cập nhật ngày ${formatVNDate(targetKey)}!`)
    } catch {
      setMessage(text)
    }
  }

  const dailyAttendanceAll = absentOnlyLogs.filter((a) => a.attendance_date === attFilterDate)
  const dailyPCount = dailyAttendanceAll.filter((a) => a.status === 'P').length
  const dailyKCount = dailyAttendanceAll.filter((a) => a.status === 'K').length
  const dailySessionOptions = Array.from(new Set(dailyAttendanceAll.map((a) => a.session_label || 'Buổi sáng')))

  const displayedAttendanceLogs = dailyAttendanceAll
    .filter((a) => {
      if (attFilterGroup !== 'ALL') {
        const st = getStudentInfo(a.student_id)
        const grp = st ? st.group_number : a.group_number
        if (Number(grp) !== Number(attFilterGroup)) return false
      }
      if (attFilterSession !== 'ALL' && (a.session_label || 'Buổi sáng') !== attFilterSession) return false
      return true
    })
    .sort((a, b) => {
      const stA = getStudentInfo(a.student_id)
      const stB = getStudentInfo(b.student_id)
      const grpA = stA ? stA.group_number : a.group_number || 99
      const grpB = stB ? stB.group_number : b.group_number || 99
      if (grpA !== grpB) return grpA - grpB
      const sesCmp = (a.session_label || '').localeCompare(b.session_label || '')
      return sesCmp !== 0 ? sesCmp : (stA?.full_name || '').localeCompare(stB?.full_name || '')
    })

  const attendanceGroupSummary = Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => {
    const grpRows = dailyAttendanceAll.filter((a) => {
      const st = getStudentInfo(a.student_id)
      const grp = st ? st.group_number : a.group_number
      return Number(grp) === num
    })
    return {
      groupNumber: num,
      pCount: grpRows.filter((r) => r.status === 'P').length,
      kCount: grpRows.filter((r) => r.status === 'K').length,
      total: grpRows.length,
    }
  })

  const rangeAttendanceLogs = absentOnlyLogs.filter((a) => {
    const d = a.attendance_date
    if (!d) return false
    if (attSummaryRange === 'THIS_WEEK') return d >= weekRange.start && d <= weekRange.end
    if (attSummaryRange === 'THIS_MONTH') return d >= monthRange.start && d <= monthRange.end
    if (attSummaryRange === 'CUSTOM') {
      if (attStartDate && d < attStartDate) return false
      if (attEndDate && d > attEndDate) return false
      return true
    }
    return true
  })

  let attSummaryLabel = 'Tất cả thời gian'
  if (attSummaryRange === 'THIS_WEEK') attSummaryLabel = `Tuần này (${formatVNDate(weekRange.start)} – ${formatVNDate(weekRange.end)})`
  else if (attSummaryRange === 'THIS_MONTH') attSummaryLabel = `Tháng này (${formatVNDate(monthRange.start)} – ${formatVNDate(monthRange.end)})`
  else if (attSummaryRange === 'CUSTOM') {
    if (attStartDate && attEndDate) attSummaryLabel = `Từ ${formatVNDate(attStartDate)} đến ${formatVNDate(attEndDate)}`
    else if (attStartDate) attSummaryLabel = `Từ ${formatVNDate(attStartDate)} trở đi`
    else if (attEndDate) attSummaryLabel = `Đến ngày ${formatVNDate(attEndDate)}`
  }

  const studentAttendanceSummary = students
    .filter((st) => (attFilterGroup === 'ALL' ? true : st.group_number === Number(attFilterGroup)))
    .map((st) => {
      const rows = rangeAttendanceLogs.filter((r) => r.student_id === st.id)
      const pCount = rows.filter((r) => r.status === 'P').length
      const kCount = rows.filter((r) => r.status === 'K').length
      const detailText = rows.map((r) => `${formatVNDate(r.attendance_date)} (${r.session_label || 'Buổi sáng'}: ${r.status})`).join(', ')
      return { ...st, pCount, kCount, totalAbsent: pCount + kCount, detailText: detailText || '—' }
    })
    .sort((a, b) => b.kCount - a.kCount || b.totalAbsent - a.totalAbsent || a.group_number - b.group_number || a.full_name.localeCompare(b.full_name))

  const summaryTotalP = studentAttendanceSummary.reduce((s, r) => s + r.pCount, 0)
  const summaryTotalK = studentAttendanceSummary.reduce((s, r) => s + r.kCount, 0)
  const todayAbsentRows = absentOnlyLogs.filter((a) => a.attendance_date === todayStr)
  const todayPCount = todayAbsentRows.filter((a) => a.status === 'P').length
  const todayKCount = todayAbsentRows.filter((a) => a.status === 'K').length

  const unresolvedFeedbackCount = feedbacks.filter((f) => !f.is_resolved).length
  const displayedFeedbacks = feedbacks.filter((fb) => {
    if (feedbackFilter === 'UNRESOLVED') return !fb.is_resolved
    if (feedbackFilter === 'RESOLVED') return Boolean(fb.is_resolved)
    return true
  })

  const filteredStudents = filterGroup === 'ALL' ? students : students.filter((s) => s.group_number === Number(filterGroup))
  const allFilteredSelected = filteredStudents.length > 0 && filteredStudents.every((s) => selectedStudentIds.includes(s.id))

  const displayedAssignments = [...assignments].sort((a, b) => {
    const stA = getStudentByProfile(a.user_id)
    const stB = getStudentByProfile(b.user_id)
    const ownA = stA ? stA.group_number : 999
    const ownB = stB ? stB.group_number : 999
    return ownA !== ownB ? ownA - ownB : getProfileLabel(a.user_id).localeCompare(getProfileLabel(b.user_id))
  })

  const isInvalidCustomRange = timeFilter === 'CUSTOM' && Boolean(customStartDate) && Boolean(customEndDate) && customStartDate > customEndDate

  const filteredLogs = scoreLogs.filter((log) => {
    const d = log.score_date
    if (!d) return false
    if (timeFilter === 'TODAY') return d === todayStr
    if (timeFilter === 'THIS_WEEK') return d >= weekRange.start && d <= weekRange.end
    if (timeFilter === 'THIS_MONTH') return d >= monthRange.start && d <= monthRange.end
    if (timeFilter === 'CUSTOM') {
      if (customStartDate && d < customStartDate) return false
      if (customEndDate && d > customEndDate) return false
      return true
    }
    return true
  })

  const rankingPeriodAttendance = absentOnlyLogs.filter((a) => {
    const d = a.attendance_date
    if (!d) return false
    if (timeFilter === 'TODAY') return d === todayStr
    if (timeFilter === 'THIS_WEEK') return d >= weekRange.start && d <= weekRange.end
    if (timeFilter === 'THIS_MONTH') return d >= monthRange.start && d <= monthRange.end
    if (timeFilter === 'CUSTOM') {
      if (customStartDate && d < customStartDate) return false
      if (customEndDate && d > customEndDate) return false
      return true
    }
    return true
  })

  let activeTimeLabel = 'Tất cả thời gian'
  let exportTimeSlug = `TatCa_${todayStr}`
  if (timeFilter === 'TODAY') {
    activeTimeLabel = `Hôm nay (${formatVNDate(todayStr)})`; exportTimeSlug = `Ngay_${todayStr}`
  } else if (timeFilter === 'THIS_WEEK') {
    activeTimeLabel = `Tuần này (${formatVNDate(weekRange.start)} – ${formatVNDate(weekRange.end)})`; exportTimeSlug = `Tuan_${weekRange.start}_den_${weekRange.end}`
  } else if (timeFilter === 'THIS_MONTH') {
    activeTimeLabel = `Tháng này (${formatVNDate(monthRange.start)} – ${formatVNDate(monthRange.end)})`; exportTimeSlug = `Thang_${todayStr.slice(0, 7)}`
  } else if (timeFilter === 'CUSTOM') {
    if (customStartDate && customEndDate) {
      activeTimeLabel = `Từ ${formatVNDate(customStartDate)} đến ${formatVNDate(customEndDate)}`; exportTimeSlug = `${customStartDate}_den_${customEndDate}`
    } else if (customStartDate) {
      activeTimeLabel = `Từ ${formatVNDate(customStartDate)} trở đi`; exportTimeSlug = `Tu_${customStartDate}`
    } else if (customEndDate) {
      activeTimeLabel = `Đến ngày ${formatVNDate(customEndDate)}`; exportTimeSlug = `Den_${customEndDate}`
    }
  }

  const displayedLogs = logGroupFilter === 'ALL'
    ? filteredLogs
    : filteredLogs.filter((log) => {
        const st = getStudentInfo(log.student_id)
        return st && st.group_number === Number(logGroupFilter)
      })

  const studentScores = students
    .map((st) => {
      const logs = filteredLogs.filter((l) => l.student_id === st.id)
      const plus = logs.filter((l) => l.total_points > 0).reduce((s, l) => s + l.total_points, 0)
      const minus = logs.filter((l) => l.total_points < 0).reduce((s, l) => s + l.total_points, 0)
      const stAtt = rankingPeriodAttendance.filter((a) => a.student_id === st.id)
      return {
        ...st, logCount: logs.length, plus, minus, total: plus + minus,
        pCount: stAtt.filter((a) => a.status === 'P').length,
        kCount: stAtt.filter((a) => a.status === 'K').length,
      }
    })
    .sort((a, b) => b.total - a.total || a.full_name.localeCompare(b.full_name))

  const selectedParentStudent = students.find((s) => String(s.id) === String(selectedParentStudentId)) || students[0] || null
  const parentScoreRow = selectedParentStudent ? studentScores.find((s) => s.id === selectedParentStudent.id) : null
  const parentAbsentList = selectedParentStudent ? rankingPeriodAttendance.filter((a) => a.student_id === selectedParentStudent.id) : []

  const parentMessageText = selectedParentStudent
    ? [
        `THÔNG BÁO RÈN LUYỆN & CHUYÊN CẦN – LỚP ${currentClassName} (${currentSchoolYear})`,
        `Phạm vi: ${activeTimeLabel}`,
        `Học sinh: ${selectedParentStudent.full_name} (Tổ ${selectedParentStudent.group_number})`,
        `• Chuyên cần: Vắng có phép (P): ${parentScoreRow?.pCount || 0} lượt | Vắng không phép (K): ${parentScoreRow?.kCount || 0} lượt${
          parentAbsentList.length > 0 ? ` (${parentAbsentList.map((r) => `${formatVNDate(r.attendance_date)} - ${r.session_label || 'Buổi sáng'}: ${r.status}`).join('; ')})` : ''
        }`,
        `• Điểm rèn luyện: Cộng ${parentScoreRow?.plus || 0}đ | Trừ ${parentScoreRow?.minus || 0}đ | Tổng: ${(parentScoreRow?.total || 0) > 0 ? `+${parentScoreRow?.total}` : parentScoreRow?.total || 0}đ`,
        ...(parentExtraNote.trim() ? [`• Lời nhắn từ GVCN: ${parentExtraNote.trim()}`] : []),
      ].join('\n')
    : ''

  async function handleCopyParentMessage() {
    if (!parentMessageText) return
    try {
      await navigator.clipboard.writeText(parentMessageText)
      setMessage(`Đã sao chép phiếu thông báo của "${selectedParentStudent.full_name}"!`)
    } catch {
      setMessage('Không sao chép tự động được, hãy bôi đen và nhấn Ctrl + C.')
    }
  }

  const watchlistStudents = students
    .map((st) => {
      const logs = filteredLogs.filter((l) => l.student_id === st.id)
      const minus = logs.filter((l) => l.total_points < 0).reduce((s, l) => s + l.total_points, 0)
      const stAtt = rankingPeriodAttendance.filter((a) => a.student_id === st.id)
      return {
        ...st, minus,
        pCount: stAtt.filter((a) => a.status === 'P').length,
        kCount: stAtt.filter((a) => a.status === 'K').length,
      }
    })
    .filter((st) => st.kCount > 0 || st.minus < 0)
    .sort((a, b) => b.kCount - a.kCount || a.minus - b.minus || a.full_name.localeCompare(b.full_name))

  const groupRanking = Array.from({ length: groupCount }, (_, i) => i + 1)
    .map((num) => {
      const members = studentScores.filter((s) => s.group_number === num)
      const plus = members.reduce((s, m) => s + m.plus, 0)
      const minus = members.reduce((s, m) => s + m.minus, 0)
      return { groupNumber: num, memberCount: members.length, plus, minus, total: plus + minus }
    })
    .sort((a, b) => b.total - a.total || a.groupNumber - b.groupNumber)

  function handleExportRankingExcel() {
    if (isInvalidCustomRange) {
      setMessage('Ngày bắt đầu đang lớn hơn ngày kết thúc.')
      return
    }
    const safeClassName = (currentClassName || 'Lop').replace(/[/\\?%*:|"<> ]+/g, '_')
    const safeYear = currentSchoolYear.replace(/[/\\?%*:|"<> ]+/g, '-')
    const exportDateDisplay = new Date().toLocaleDateString('vi-VN')
    const wb = XLSX.utils.book_new()

    const wsGroups = XLSX.utils.aoa_to_sheet([
      [`BÁO CÁO THI ĐUA CÁC TỔ – LỚP ${currentClassName.toUpperCase()} – NĂM HỌC ${currentSchoolYear}`],
      [`Phạm vi thống kê: ${activeTimeLabel}`, '', `Ngày xuất: ${exportDateDisplay}`],
      [],
      ['Xếp hạng', 'Tổ', 'Sĩ số', 'Điểm cộng', 'Điểm trừ', 'Tổng điểm'],
      ...groupRanking.map((g, idx) => [`Hạng ${idx + 1}`, `Tổ ${g.groupNumber}`, g.memberCount, g.plus, g.minus, g.total]),
    ])
    wsGroups['!cols'] = [{ wch: 14 }, { wch: 12 }, { wch: 10 }, { wch: 14 }, { wch: 14 }, { wch: 14 }]
    XLSX.utils.book_append_sheet(wb, wsGroups, 'XepHangTo')

    const wsStudents = XLSX.utils.aoa_to_sheet([
      [`BẢNG ĐIỂM CÁ NHÂN HỌC SINH – LỚP ${currentClassName.toUpperCase()} – NĂM HỌC ${currentSchoolYear}`],
      [`Phạm vi thống kê: ${activeTimeLabel}`, '', '', `Ngày xuất: ${exportDateDisplay}`],
      [],
      ['Hạng', 'Họ và tên', 'Giới tính', 'Tổ', 'Vai trò', 'Số lượt chấm', 'Điểm cộng', 'Điểm trừ', 'Tổng điểm'],
      ...studentScores.map((st, idx) => [idx + 1, st.full_name, st.gender || '', `Tổ ${st.group_number}`, st.group_role || 'Thành viên', st.logCount, st.plus, st.minus, st.total]),
    ])
    wsStudents['!cols'] = [{ wch: 8 }, { wch: 26 }, { wch: 11 }, { wch: 10 }, { wch: 14 }, { wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 12 }]
    XLSX.utils.book_append_sheet(wb, wsStudents, 'DiemCaNhan')

    const wsAttendance = XLSX.utils.aoa_to_sheet([
      [`TỔNG HỢP CHUYÊN CẦN (P / K) – LỚP ${currentClassName.toUpperCase()} – NĂM HỌC ${currentSchoolYear}`],
      [`Phạm vi thống kê: ${activeTimeLabel}`, '', '', `Ngày xuất: ${exportDateDisplay}`],
      [],
      ['STT', 'Họ và tên', 'Tổ', 'Vắng có phép (P)', 'Vắng không phép (K)', 'Tổng lượt vắng', 'Chi tiết ngày & buổi vắng'],
      ...students.slice().sort((a, b) => a.group_number - b.group_number || a.full_name.localeCompare(b.full_name)).map((st, idx) => {
        const rows = rankingPeriodAttendance.filter((r) => r.student_id === st.id)
        const pCount = rows.filter((r) => r.status === 'P').length
        const kCount = rows.filter((r) => r.status === 'K').length
        const detailText = rows.map((r) => `${formatVNDate(r.attendance_date)} (${r.session_label || 'Buổi sáng'}: ${r.status})`).join(', ')
        return [idx + 1, st.full_name, `Tổ ${st.group_number}`, pCount, kCount, pCount + kCount, detailText || '—']
      }),
    ])
    wsAttendance['!cols'] = [{ wch: 6 }, { wch: 26 }, { wch: 10 }, { wch: 16 }, { wch: 18 }, { wch: 15 }, { wch: 42 }]
    XLSX.utils.book_append_sheet(wb, wsAttendance, 'ChuyenCan_PK')

    const wsLogs = XLSX.utils.aoa_to_sheet([
      [`NHẬT KÝ CHI TIẾT CHẤM ĐIỂM – LỚP ${currentClassName.toUpperCase()} – NĂM HỌC ${currentSchoolYear}`],
      [`Phạm vi thống kê: ${activeTimeLabel}`, '', '', `Ngày xuất: ${exportDateDisplay}`],
      [],
      ['STT', 'Ngày', 'Học sinh', 'Tổ', 'Tiêu chí', 'Số lượng', 'Điểm/đơn vị', 'Tổng điểm', 'Người chấm', 'Ghi chú'],
      ...filteredLogs.map((log, idx) => {
        const st = getStudentInfo(log.student_id)
        const totalPts = log.total_points ?? (Number(log.quantity) || 1) * (Number(log.points_per_unit) || 0)
        return [idx + 1, log.score_date, st ? st.full_name : `HS #${log.student_id}`, st ? `Tổ ${st.group_number}` : '', getCriterionName(log.criterion_id), log.quantity, log.points_per_unit, totalPts, getProfileLabel(log.graded_by), log.note || '']
      }),
    ])
    wsLogs['!cols'] = [{ wch: 6 }, { wch: 13 }, { wch: 24 }, { wch: 9 }, { wch: 30 }, { wch: 10 }, { wch: 13 }, { wch: 12 }, { wch: 22 }, { wch: 26 }]
    XLSX.utils.book_append_sheet(wb, wsLogs, 'NhatKyChamDiem')

    const fileName = `Bao_Cao_Thi_Dua_Lop_${safeClassName}_${safeYear}_${exportTimeSlug}.xlsx`
    XLSX.writeFile(wb, fileName)
    setMessage(`Đã xuất file báo cáo Excel "${fileName}" (4 sheet) thành công!`)
  }

  const annCounts = announcements.reduce(
    (acc, item) => {
      acc.all += 1
      if (detectAnnouncementCategory(item) === 'ACTIVITY') acc.activity += 1
      else acc.notice += 1
      return acc
    },
    { all: 0, notice: 0, activity: 0 }
  )

  const displayedAnnouncements = announcements
    .filter((item) => {
      if (annFilterCategory === 'ALL') return true
      return detectAnnouncementCategory(item) === annFilterCategory
    })
    .slice()
    .sort((a, b) => {
      const pinDiff = Number(Boolean(b.is_pinned)) - Number(Boolean(a.is_pinned))
      if (pinDiff !== 0) return pinDiff
      if (annSortMode === 'MOST_HEARTS') {
        const heartDiff = (Number(b.hearts_count) || 0) - (Number(a.hearts_count) || 0)
        if (heartDiff !== 0) return heartDiff
      }
      return String(b.created_at || '').localeCompare(String(a.created_at || ''))
    })

  const rankBadges = ['🥇 Hạng 1', '🥈 Hạng 2', '🥉 Hạng 3']
  const roleOptions = ['Thành viên', 'Tổ phó', 'Tổ trưởng']

  if (loading) return <div className="loading-box">Đang tải dữ liệu lớp học...</div>

  return (
    <section className="dashboard-content">
      {activeTab !== 'home' && (
        <div className="sub-nav">
          <button type="button" className="nav-back-btn" onClick={() => setActiveTab('home')}>← Quay lại Bảng điều khiển</button>
          <div className="sub-nav-tabs">
            <button type="button" className={activeTab === 'classes' ? 'tab-btn active' : 'tab-btn'} onClick={() => setActiveTab('classes')}>🏫 Năm học &amp; Lớp ({allClasses.length})</button>
            {activeClass && (
              <>
                <button type="button" className={activeTab === 'students' ? 'tab-btn active' : 'tab-btn'} onClick={() => setActiveTab('students')}>📋 Học sinh ({students.length})</button>
                <button type="button" className={activeTab === 'criteria' ? 'tab-btn active' : 'tab-btn'} onClick={() => setActiveTab('criteria')}>⭐ Tiêu chí ({criteria.length})</button>
                <button type="button" className={activeTab === 'leaders' ? 'tab-btn active' : 'tab-btn'} onClick={() => setActiveTab('leaders')}>👥 Phân công ({assignments.length})</button>
                <button type="button" className={activeTab === 'attendance' ? 'tab-btn active' : 'tab-btn'} onClick={() => setActiveTab('attendance')}>📅 Điểm danh ({todayAbsentRows.length})</button>
                <button type="button" className={activeTab === 'ranking' ? 'tab-btn active' : 'tab-btn'} onClick={() => setActiveTab('ranking')}>🏆 Thi đua</button>
                <button type="button" className={activeTab === 'announcements' ? 'tab-btn active' : 'tab-btn'} onClick={() => setActiveTab('announcements')}>📌 Bảng tin lớp ({announcements.length})</button>
                <button type="button" className={activeTab === 'feedbacks' ? 'tab-btn active' : 'tab-btn'} onClick={() => setActiveTab('feedbacks')}>💬 Ý kiến HS &amp; PH ({unresolvedFeedbackCount})</button>
              </>
            )}
          </div>
        </div>
      )}

      {message && <div className="status-banner">{message}</div>}

      {activeTab === 'home' && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '12px', marginBottom: '12px' }}>
            <div>
              <h2 style={{ margin: 0 }}>{activeClass ? `Bảng điều khiển Giáo viên – Lớp ${currentClassName}` : 'Chào mừng Thầy/Cô đến với Lớp Học Hạnh Phúc'}</h2>
              <p className="subtitle" style={{ margin: '4px 0 0' }}>
                {activeClass ? (
                  <>
                    Năm học {currentSchoolYear} · {groupCount} tổ · Mã lớp: <strong style={{ color: '#0369a1' }}>{currentClassCode}</strong> · MK chung HS: <strong>{activeClass.member_password || '123456'}</strong>
                    {currentLockedDate ? <> · 🔒 Khóa sổ đến: <strong>{formatVNDate(currentLockedDate)}</strong></> : null}
                  </>
                ) : 'Hãy tạo lớp học đầu tiên của Thầy/Cô để bắt đầu quản lý.'}
              </p>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <button type="button" className="nav-back-btn" onClick={() => setShowTeacherPasswordBox((prev) => !prev)}>🔑 Đổi mật khẩu GV</button>
              {activeClass && (
                <>
                  <label className="nav-back-btn" style={{ cursor: isSavingBanner ? 'wait' : 'pointer', display: 'inline-block' }}>
                    {isSavingBanner ? '⏳ Đang lưu ảnh...' : '🖼️ Đổi hình nền lớp'}
                    <input type="file" accept="image/*" disabled={isSavingBanner} onChange={handleUploadClassBanner} style={{ display: 'none' }} />
                  </label>
                  {activeClass.banner_url && (
                    <button
                      type="button"
                      className="nav-back-btn"
                      disabled={isSavingBanner}
                      onClick={handleRemoveClassBanner}
                      style={{ color: '#b91c1c', borderColor: '#fecaca' }}
                    >
                      ✕ Xóa hình nền
                    </button>
                  )}
                </>
              )}
              {activeClass && currentClassCode && (
                <button type="button" className="primary-btn" onClick={() => handleCopyClassLink(activeClass)}>🔗 Sao chép link gửi lớp</button>
              )}
              {activeClass && students.length > 0 && (
                <button
                  type="button"
                  className="nav-back-btn"
                  onClick={() => setShowPresentationModal(true)}
                  style={{ borderColor: '#0284c7', color: '#0369a1', fontWeight: 700 }}
                >
                  🎬 Trình chiếu sinh hoạt lớp
                </button>
              )}
              {allClasses.length > 0 && (
                <select
                  value={activeClass?.id || ''}
                  disabled={isSwitchingClass}
                  onChange={(e) => {
                    const target = allClasses.find((c) => String(c.id) === String(e.target.value))
                    if (target) handleActivateClass(target)
                  }}
                  style={{ padding: '8px 12px', borderRadius: '10px', border: '1px solid #0284c7', background: '#f0f9ff', color: '#0369a1', fontWeight: 600, cursor: 'pointer' }}
                >
                  {allClasses.map((c) => <option key={c.id} value={c.id}>Năm học {c.school_year || '2026-2027'} – Lớp {c.name}</option>)}
                </select>
              )}
              <button type="button" className="nav-back-btn" onClick={() => setActiveTab('classes')}>➕ Tạo lớp / Năm học mới</button>
            </div>
          </div>

          {activeClass && students.length > 0 && (
            <div
              className="panel"
              style={{
                marginBottom: '18px', padding: '14px 16px',
                borderLeft: isClassOffOnTargetDate
                  ? '4px solid #64748b'
                  : incompleteGroups.length > 0
                  ? '4px solid #dc2626'
                  : '4px solid #16a34a',
                background: isClassOffOnTargetDate
                  ? '#f8fafc'
                  : incompleteGroups.length > 0
                  ? '#fff5f5'
                  : '#f0fdf4',
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '10px', marginBottom: isClassOffOnTargetDate ? 0 : '10px' }}>
                <div>
                  <strong
                    style={{
                      fontSize: '15px',
                      color: isClassOffOnTargetDate
                        ? '#334155'
                        : incompleteGroups.length > 0
                        ? '#991b1b'
                        : '#15803d',
                    }}
                  >
                    {isClassOffOnTargetDate
                      ? `🏖️ Hôm nay lớp nghỉ (${formatVNDate(targetKey)})`
                      : incompleteGroups.length > 0
                      ? `🔔 Cảnh báo: Còn ${incompleteGroups.length}/${groupCount} tổ chưa cập nhật đủ dữ liệu ngày ${formatVNDate(targetKey)}`
                      : `✅ Đủ dữ liệu: Tất cả ${groupCount}/${groupCount} tổ đã cập nhật xong ngày ${formatVNDate(targetKey)}`}
                  </strong>
                  <div style={{ fontSize: '13px', color: '#475569', marginTop: '2px' }}>
                    {isClassOffOnTargetDate
                      ? 'Ngày nghỉ của lớp — không tính chỉ tiêu cập nhật điểm danh và chấm điểm.'
                      : 'Kiểm tra trước hoặc trong 15 phút đầu giờ sáng để nhắc tổ trưởng cập nhật từ sổ theo dõi của tổ.'}
                  </div>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => setCheckUpdateDate(prevSchoolDayStr)}
                    style={{
                      padding: '5px 10px', borderRadius: '7px', cursor: 'pointer', fontWeight: 600,
                      background: targetKey === prevSchoolDayStr ? '#e0f2fe' : '#ffffff',
                      color: targetKey === prevSchoolDayStr ? '#0369a1' : '#334155',
                      border: targetKey === prevSchoolDayStr ? '2px solid #0284c7' : '1px solid #cbd5e1',
                    }}
                  >
                    Buổi trước ({formatVNDate(prevSchoolDayStr)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setCheckUpdateDate(todayStr)}
                    style={{
                      padding: '5px 10px', borderRadius: '7px', cursor: 'pointer', fontWeight: 600,
                      background: targetKey === todayStr ? '#e0f2fe' : '#ffffff',
                      color: targetKey === todayStr ? '#0369a1' : '#334155',
                      border: targetKey === todayStr ? '2px solid #0284c7' : '1px solid #cbd5e1',
                    }}
                  >
                    Hôm nay
                  </button>
                  <input
                    type="date"
                    value={targetKey}
                    onChange={(e) => {
                      if (e.target.value) setCheckUpdateDate(e.target.value)
                    }}
                    style={{ padding: '5px 9px', borderRadius: '7px', border: '1px solid #0284c7', background: '#ffffff', fontWeight: 600 }}
                  />
                  <button
                    type="button"
                    onClick={() => handleToggleClassOffDay(targetKey)}
                    style={{
                      padding: '6px 12px',
                      borderRadius: '8px',
                      border: isClassOffOnTargetDate ? '1px solid #0284c7' : '1px solid #cbd5e1',
                      background: isClassOffOnTargetDate ? '#e0f2fe' : '#ffffff',
                      color: isClassOffOnTargetDate ? '#0369a1' : '#334155',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                    }}
                  >
                    {isClassOffOnTargetDate ? '↩️ Bỏ đánh dấu nghỉ' : '🏖️ Đánh dấu ngày nghỉ'}
                  </button>
                  {!isClassOffOnTargetDate && incompleteGroups.length > 0 && (
                    <button type="button" onClick={handleCopyMissingGroupReminder} style={{ padding: '6px 12px', borderRadius: '8px', border: 'none', background: '#dc2626', color: '#ffffff', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}>
                      📋 Sao chép nhắc Zalo
                    </button>
                  )}
                </div>
              </div>

              {!isClassOffOnTargetDate && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '10px' }}>
                  {groupUpdateStatuses.map((g) => (
                    <div key={g.groupNumber} style={{ background: '#ffffff', border: g.isComplete ? '1px solid #86efac' : '1px solid #fca5a5', borderRadius: '8px', padding: '9px 12px', fontSize: '13px' }}>
                      <div style={{ fontWeight: 700, color: '#0f172a', marginBottom: '4px' }}>
                        Tổ {g.groupNumber} <span style={{ fontWeight: 500, color: '#64748b' }}>{g.leaderNames.length > 0 ? `(${g.leaderNames.join(', ')})` : '(Chưa gán tổ trưởng)'}</span>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <span style={{ color: g.hasAttendanceUpdated ? '#15803d' : '#b91c1c', fontWeight: 600 }}>
                          {g.hasAttendanceUpdated ? '✓ Điểm danh: Đã cập nhật' : '✗ Điểm danh: Chưa cập nhật'}
                        </span>
                        <span style={{ color: g.hasScoreUpdated ? '#15803d' : '#b91c1c', fontWeight: 600 }}>
                          {g.hasScoreUpdated ? `✓ Chấm điểm: Đã nhập (${g.groupScoreCount} lượt)` : '✗ Chấm điểm: Chưa nhập'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeClass && (
            <div className="panel" style={{ marginBottom: '18px', padding: '12px 16px', borderLeft: '4px solid #f59e0b', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
              <div style={{ fontSize: '14px', color: '#334155' }}>
                <strong>🔒 Khóa sổ dữ liệu lớp {currentClassName}:</strong>{' '}
                {currentLockedDate ? (
                  <>Đang khóa từ ngày <strong>{formatVNDate(currentLockedDate)}</strong> trở về trước (Ban cán sự không sửa/xóa được).</>
                ) : (
                  <span>Chưa khóa ngày nào (Ban cán sự có thể sửa/xóa các ngày đã chấm).</span>
                )}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                <input type="date" value={lockDateInput} onChange={(e) => setLockDateInput(e.target.value)} style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff' }} />
                <button type="button" className="primary-btn" disabled={isSavingLockDate || !lockDateInput} onClick={() => handleSaveLockDate(lockDateInput)} style={{ padding: '7px 12px', fontSize: '13px', background: '#d97706' }}>
                  {isSavingLockDate ? 'Đang lưu...' : '🔒 Chốt khóa sổ'}
                </button>
                {currentLockedDate && (
                  <button type="button" disabled={isSavingLockDate} onClick={() => handleSaveLockDate('')} style={{ padding: '7px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#334155', fontSize: '13px', fontWeight: 600, cursor: 'pointer' }}>
                    🔓 Mở khóa sổ
                  </button>
                )}
              </div>
            </div>
          )}

          {showTeacherPasswordBox && (
            <div className="panel" style={{ marginBottom: '18px', borderLeft: '4px solid #0f766e' }}>
              <div className="sub-nav" style={{ marginBottom: '10px' }}>
                <h3 style={{ margin: 0 }}>🔑 Đổi mật khẩu tài khoản Giáo viên</h3>
                <button type="button" onClick={() => { setShowTeacherPasswordBox(false); setNewTeacherPassword(''); setConfirmTeacherPassword('') }} style={{ padding: '5px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#ffffff', cursor: 'pointer' }}>✕ Đóng</button>
              </div>
              <form onSubmit={handleChangeTeacherPassword} className="inline-form">
                <input type="password" placeholder="Mật khẩu mới (từ 6 ký tự trở lên) *" value={newTeacherPassword} onChange={(e) => setNewTeacherPassword(e.target.value)} minLength={6} required />
                <input type="password" placeholder="Nhập lại mật khẩu mới *" value={confirmTeacherPassword} onChange={(e) => setConfirmTeacherPassword(e.target.value)} minLength={6} required />
                <button type="submit" className="primary-btn" disabled={isUpdatingTeacherPassword}>{isUpdatingTeacherPassword ? 'Đang cập nhật...' : '💾 Lưu mật khẩu mới'}</button>
              </form>
            </div>
          )}

          <div className="dashboard-grid">
            <button type="button" className="dashboard-card clickable" onClick={() => setActiveTab('classes')}>
              <span className="card-icon">🏫</span>
              <h3>Năm học &amp; Lớp học</h3>
              <p>{activeClass ? `Lớp ${currentClassName} (${currentSchoolYear}) · Mã lớp: ${currentClassCode}` : 'Tạo lớp mới theo năm học (VD: 6/1, 7/5...)'}</p>
              <span className="badge-open">Chọn / Tạo lớp →</span>
            </button>

            {activeClass && (
              <>
                <button type="button" className="dashboard-card clickable" onClick={() => setActiveTab('students')}>
                  <span className="card-icon">📋</span>
                  <h3>Danh sách học sinh</h3>
                  <p>Hiện có {students.length} học sinh trong {groupCount} tổ</p>
                  <span className="badge-open">Mở quản lý →</span>
                </button>

                <button type="button" className="dashboard-card clickable" onClick={() => setActiveTab('criteria')}>
                  <span className="card-icon">⭐</span>
                  <h3>Tiêu chí rèn luyện</h3>
                  <p>Đang có {criteria.length} tiêu chí cộng/trừ điểm</p>
                  <span className="badge-open">Xem tiêu chí →</span>
                </button>

                <button type="button" className="dashboard-card clickable" onClick={() => setActiveTab('leaders')}>
                  <span className="card-icon">👥</span>
                  <h3>Phân công &amp; Mật khẩu HS</h3>
                  <p>{assignments.length} tài khoản Ban cán sự · Cài mật khẩu Cổng Thành viên</p>
                  <span className="badge-open">Quản lý tài khoản →</span>
                </button>

                <button type="button" className="dashboard-card clickable" onClick={() => setActiveTab('attendance')}>
                  <span className="card-icon">📅</span>
                  <h3>Điểm danh vắng (P / K)</h3>
                  <p>Hôm nay ({formatVNDate(todayStr)}): {todayAbsentRows.length === 0 ? 'Chưa ghi nhận vắng' : `${todayAbsentRows.length} lượt vắng (P: ${todayPCount}, K: ${todayKCount})`}</p>
                  <span className="badge-open">Xem ngày &amp; tổng hợp kỳ →</span>
                </button>

                <button type="button" className="dashboard-card clickable" onClick={() => setActiveTab('ranking')}>
                  <span className="card-icon">🏆</span>
                  <h3>Tổng hợp thi đua</h3>
                  <p>Bảng xếp hạng {groupCount} tổ &amp; điểm cá nhân ({scoreLogs.length} lượt chấm)</p>
                  <span className="badge-open">Xem xếp hạng →</span>
                </button>

                <button type="button" className="dashboard-card clickable" onClick={() => setActiveTab('announcements')}>
                  <span className="card-icon">📌</span>
                  <h3>Bảng tin của lớp</h3>
                  <p>{announcements.length} bài đăng · Tối đa {MAX_ANN_IMAGES} ảnh gọn/bài, link video &amp; vinh danh</p>
                  <span className="badge-open">Quản lý bảng tin →</span>
                </button>

                <button type="button" className="dashboard-card clickable" onClick={() => setActiveTab('feedbacks')}>
                  <span className="card-icon">💬</span>
                  <h3>Ý kiến HS &amp; PH</h3>
                  <p>
                    {feedbacks.length === 0
                      ? 'Chưa có ý kiến nào từ phụ huynh / học sinh'
                      : `${unresolvedFeedbackCount} chưa xử lý / ${feedbacks.length} tổng ý kiến`}
                  </p>
                  <span className="badge-open">Xem ý kiến →</span>
                </button>
              </>
            )}
          </div>
        </>
      )}

      {activeTab === 'announcements' && activeClass && (
        <div className="panel" style={{ marginBottom: '20px', borderLeft: '4px solid #0f766e' }}>
          <h2 style={{ marginTop: 0 }}>📌 Quản lý Bảng tin của lớp {currentClassName} ({currentSchoolYear})</h2>
          <p className="subtitle" style={{ marginTop: '-6px', marginBottom: '14px' }}>
            Phân loại Thông báo / Hoạt động, tải tối đa {MAX_ANN_IMAGES} ảnh/bài (tự nén ≤500 KB/ảnh), link video, ghim hoặc chỉnh sửa bài bất cứ lúc nào.
          </p>

          <form onSubmit={handleCreateAnnouncement} style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '20px', background: '#f8fafc', padding: '14px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
              <select
                value={annCategoryInput}
                onChange={(e) => setAnnCategoryInput(e.target.value)}
                style={{ padding: '9px 12px', borderRadius: '8px', border: '1px solid #0f766e', background: '#ffffff', fontWeight: 700, color: '#0f766e' }}
              >
                <option value="NOTICE">📢 Thông báo / Dặn dò</option>
                <option value="ACTIVITY">🎉 Hoạt động của lớp</option>
              </select>
              <input
                type="text"
                style={{ flex: 1, minWidth: '240px' }}
                placeholder={annCategoryInput === 'ACTIVITY' ? 'Tiêu đề hoạt động (VD: Vui hội trăng rằm, Cắm hoa 20/11...)*' : 'Tiêu đề thông báo (VD: Lịch họp phụ huynh, Dặn dò tuần mới...)*'}
                value={annTitleInput}
                onChange={(e) => setAnnTitleInput(e.target.value)}
                required
              />
            </div>

            <textarea
              rows={3}
              className="bulk-textarea"
              placeholder="Nội dung thông báo hoặc mô tả hoạt động của lớp..."
              value={annContentInput}
              onChange={(e) => setAnnContentInput(e.target.value)}
              required
            />

            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' }}>
              <label className="nav-back-btn" style={{ cursor: 'pointer', display: 'inline-block' }}>
                🖼️ Chọn ảnh gọn (tối đa {MAX_ANN_IMAGES} ảnh · ≤500 KB/ảnh)
                <input type="file" accept="image/*" multiple onChange={handleSelectAnnouncementImage} style={{ display: 'none' }} />
              </label>
              {annImageInfo && (
                <span style={{ fontSize: '13px', color: '#0f766e', fontWeight: 600 }}>
                  ✓ {annImageInfo}
                </span>
              )}
              {annImageList.length > 0 && (
                <button
                  type="button"
                  onClick={() => { setAnnImageList([]); setAnnImageInfo('') }}
                  style={{ padding: '5px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#ffffff', cursor: 'pointer', fontSize: '12.5px' }}
                >
                  Bỏ hết ảnh
                </button>
              )}
            </div>

            {annImageList.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                {annImageList.map((src, idx) => (
                  <div key={`new-img-${idx}`} style={{ position: 'relative' }}>
                    <img
                      src={src}
                      alt={`Ảnh xem trước ${idx + 1}`}
                      style={{ width: '130px', height: '100px', objectFit: 'cover', borderRadius: '8px', border: '1px solid #cbd5e1', display: 'block' }}
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveNewAnnImage(idx)}
                      title="Xóa ảnh này"
                      style={{
                        position: 'absolute', top: '4px', right: '4px',
                        width: '22px', height: '22px', borderRadius: '50%',
                        border: 'none', background: 'rgba(185, 28, 28, 0.9)',
                        color: '#fff', fontWeight: 700, fontSize: '12px', cursor: 'pointer',
                      }}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
            <label style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', fontSize: '13.5px', color: '#334155' }}>
              <span>📅 Ngày đăng hiển thị:</span>
              <input
                type="date"
                value={annDateInput}
                onChange={(e) => setAnnDateInput(e.target.value)}
                style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff' }}
              />
            </label>

            <input
              type="url"
              placeholder="Đường link video (YouTube, Google Drive... - không bắt buộc)"
              value={annVideoUrlInput}
              onChange={(e) => setAnnVideoUrlInput(e.target.value)}
            />

            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '14px', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={annPinnedInput}
                  onChange={(e) => setAnnPinnedInput(e.target.checked)}
                />
                Ghim lên đầu bảng tin của lớp
              </label>
              <button type="submit" className="primary-btn" disabled={isSavingAnnouncement || !annTitleInput.trim() || !annContentInput.trim()}>
                {isSavingAnnouncement ? 'Đang đăng...' : '📌 Đăng lên Bảng tin'}
              </button>
            </div>
          </form>

          <div className="sub-nav" style={{ marginBottom: '12px', flexWrap: 'wrap', gap: '10px' }}>
            <div className="filter-bar" style={{ margin: 0 }}>
              <button
                type="button"
                className={annFilterCategory === 'ALL' ? 'filter-btn active' : 'filter-btn'}
                onClick={() => setAnnFilterCategory('ALL')}
              >
                Tất cả ({annCounts.all})
              </button>
              <button
                type="button"
                className={annFilterCategory === 'NOTICE' ? 'filter-btn active' : 'filter-btn'}
                onClick={() => setAnnFilterCategory('NOTICE')}
              >
                📢 Thông báo ({annCounts.notice})
              </button>
              <button
                type="button"
                className={annFilterCategory === 'ACTIVITY' ? 'filter-btn active' : 'filter-btn'}
                onClick={() => setAnnFilterCategory('ACTIVITY')}
              >
                🎉 Hoạt động ({annCounts.activity})
              </button>
            </div>

            <select
              value={annSortMode}
              onChange={(e) => setAnnSortMode(e.target.value)}
              style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', fontSize: '13px', fontWeight: 600 }}
            >
              <option value="NEWEST">🕒 Mới nhất</option>
              <option value="MOST_HEARTS">❤️ Nhiều tim nhất</option>
            </select>
          </div>

          {displayedAnnouncements.length === 0 ? (
            <div className="empty-cell" style={{ padding: '20px' }}>Chưa có bài đăng nào trong mục này.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {displayedAnnouncements.map((ann) => {
                const isEditingThis = editingAnnouncementId === ann.id
                const category = detectAnnouncementCategory(ann)
                const heartCount = Number(ann.hearts_count) || 0
                const itemImages = parseAnnouncementImages(ann.image_url)

                return (
                  <div
                    key={ann.id}
                    style={{
                      background: ann.is_pinned ? '#f0fdfa' : '#f8fafc',
                      border: ann.is_pinned ? '1px solid #99f6e4' : '1px solid #e2e8f0',
                      borderRadius: '10px',
                      padding: '12px 14px',
                    }}
                  >
                    {isEditingThis ? (
                      <form onSubmit={(e) => handleSaveEditAnnouncement(e, ann)} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        <strong style={{ color: '#0369a1' }}>✏️ Chỉnh sửa bài đăng</strong>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                          <select
                            value={editAnnCategory}
                            onChange={(e) => setEditAnnCategory(e.target.value)}
                            style={{ padding: '8px 10px', borderRadius: '8px', border: '1px solid #0284c7', background: '#ffffff', fontWeight: 600 }}
                          >
                            <option value="NOTICE">📢 Thông báo</option>
                            <option value="ACTIVITY">🎉 Hoạt động</option>
                          </select>
                          <input
                            type="text"
                            style={{ flex: 1, minWidth: '220px' }}
                            value={editAnnTitle}
                            onChange={(e) => setEditAnnTitle(e.target.value)}
                            placeholder="Tiêu đề bài đăng *"
                            required
                          />
                        </div>

                        <textarea
                          rows={3}
                          className="bulk-textarea"
                          value={editAnnContent}
                          onChange={(e) => setEditAnnContent(e.target.value)}
                          placeholder="Nội dung bài đăng *"
                          required
                        />

                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' }}>
                          <label className="nav-back-btn" style={{ cursor: 'pointer', display: 'inline-block' }}>
                            🖼️ Thêm ảnh gọn (tối đa {MAX_ANN_IMAGES} ảnh)
                            <input type="file" accept="image/*" multiple onChange={handleSelectEditAnnouncementImage} style={{ display: 'none' }} />
                          </label>
                          {editAnnImageInfo && (
                            <span style={{ fontSize: '12.5px', color: '#0f766e', fontWeight: 600 }}>{editAnnImageInfo}</span>
                          )}
                          {editAnnImageList.length > 0 && (
                            <button
                              type="button"
                              onClick={() => { setEditAnnImageList([]); setEditAnnImageInfo('') }}
                              style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#ffffff', cursor: 'pointer', fontSize: '12.5px' }}
                            >
                              Xóa hết ảnh
                            </button>
                          )}
                        </div>

                        {editAnnImageList.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                            {editAnnImageList.map((src, idx) => (
                              <div key={`edit-img-${idx}`} style={{ position: 'relative' }}>
                                <img
                                  src={src}
                                  alt={`Xem trước ảnh sửa ${idx + 1}`}
                                  style={{ width: '120px', height: '90px', objectFit: 'cover', borderRadius: '8px', border: '1px solid #cbd5e1', display: 'block' }}
                                />
                                <button
                                  type="button"
                                  onClick={() => handleRemoveEditAnnImage(idx)}
                                  title="Xóa ảnh này"
                                  style={{
                                    position: 'absolute', top: '4px', right: '4px',
                                    width: '20px', height: '20px', borderRadius: '50%',
                                    border: 'none', background: 'rgba(185, 28, 28, 0.9)',
                                    color: '#fff', fontWeight: 700, fontSize: '11px', cursor: 'pointer',
                                  }}
                                >
                                  ×
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                        <label style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', fontSize: '13.5px', color: '#334155' }}>
                          <span>📅 Ngày đăng hiển thị:</span>
                          <input
                            type="date"
                            value={editAnnDate}
                            onChange={(e) => setEditAnnDate(e.target.value)}
                            style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff' }}
                          />
                        </label>

                        <input
                          type="url"
                          placeholder="Đường link video (YouTube, Google Drive... - không bắt buộc)"
                          value={editAnnVideoUrl}
                          onChange={(e) => setEditAnnVideoUrl(e.target.value)}
                        />

                        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '13.5px', cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={editAnnPinned}
                              onChange={(e) => setEditAnnPinned(e.target.checked)}
                            />
                            Ghim lên đầu bảng tin
                          </label>
                          <div style={{ display: 'flex', gap: '8px' }}>
                            <button type="submit" className="primary-btn" disabled={isUpdatingAnnouncement} style={{ padding: '7px 14px', fontSize: '13px' }}>
                              {isUpdatingAnnouncement ? 'Đang lưu...' : '💾 Lưu thay đổi'}
                            </button>
                            <button
                              type="button"
                              onClick={handleCancelEditAnnouncement}
                              style={{ padding: '7px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', cursor: 'pointer', fontSize: '13px' }}
                            >
                              Hủy
                            </button>
                          </div>
                        </div>
                      </form>
                    ) : (
                      <>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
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
                            <strong>{ann.is_pinned ? '📌 ' : ''}{ann.title}</strong>
                            <span style={{ fontSize: '12.5px', color: '#64748b' }}>· {formatVNDate(ann.created_at)}</span>
                            {heartCount > 0 && (
                              <span style={{ fontSize: '12px', color: '#be123c', fontWeight: 700 }}>· ❤️ {heartCount}</span>
                            )}
                          </div>
                          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                            <button
                              type="button"
                              onClick={() => handleStartEditAnnouncement(ann)}
                              style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #0284c7', background: '#e0f2fe', color: '#0369a1', cursor: 'pointer', fontSize: '12.5px', fontWeight: 600 }}
                            >
                              ✏️ Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => handleTogglePinAnnouncement(ann)}
                              style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#ffffff', cursor: 'pointer', fontSize: '12.5px', fontWeight: 600 }}
                            >
                              {ann.is_pinned ? 'Bỏ ghim' : '📌 Ghim'}
                            </button>
                            <button type="button" className="danger-link" onClick={() => handleDeleteAnnouncement(ann)}>
                              Xóa
                            </button>
                          </div>
                        </div>
                        <div style={{ marginTop: '6px', color: '#0f172a', whiteSpace: 'pre-wrap', fontSize: '13.5px' }}>{ann.content}</div>
                        {itemImages.length > 0 && (
                          <div style={{ marginTop: '8px', display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                            {itemImages.map((src, i) => (
                              <img
                                key={`post-img-${ann.id}-${i}`}
                                src={src}
                                alt={`${ann.title} (${i + 1})`}
                                style={{ maxHeight: '140px', borderRadius: '8px', border: '1px solid #e2e8f0' }}
                              />
                            ))}
                          </div>
                        )}
                        {ann.video_url && (
                          <div style={{ marginTop: '6px', fontSize: '13px', color: '#0369a1' }}>
                            🎬 Link video: {ann.video_url}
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
      )}

      {activeTab === 'feedbacks' && activeClass && (
        <div className="panel" style={{ marginBottom: '20px', borderLeft: '4px solid #0f766e' }}>
          <div className="sub-nav" style={{ marginBottom: '12px', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h2 style={{ margin: 0 }}>📝 Đơn xin phép nghỉ học – Lớp {currentClassName} ({currentSchoolYear})</h2>
              <p className="subtitle" style={{ margin: '4px 0 0' }}>
                Bấm <strong>Duyệt</strong> sẽ tự động ghi nhận <strong>P (Vắng có phép)</strong> vào bảng điểm danh hôm đó.
              </p>
            </div>
            <div className="filter-bar" style={{ margin: 0 }}>
              <button type="button" className={leaveFilter === 'PENDING' ? 'filter-btn active' : 'filter-btn'} onClick={() => setLeaveFilter('PENDING')}>
                Chờ duyệt ({leaveRequests.filter((r) => r.status === 'PENDING').length})
              </button>
              <button type="button" className={leaveFilter === 'ALL' ? 'filter-btn active' : 'filter-btn'} onClick={() => setLeaveFilter('ALL')}>
                Tất cả ({leaveRequests.length})
              </button>
            </div>
          </div>

          {leaveRequests.filter((r) => (leaveFilter === 'PENDING' ? r.status === 'PENDING' : true)).length === 0 ? (
            <div className="empty-cell" style={{ padding: '16px' }}>Không có đơn xin phép nào trong mục này.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {leaveRequests
                .filter((r) => (leaveFilter === 'PENDING' ? r.status === 'PENDING' : true))
                .map((reqItem) => {
                  const st = getStudentInfo(reqItem.student_id)
                  const isDeletingThis = deletingLeaveId === reqItem.id
                  return (
                    <div
                      key={reqItem.id}
                      style={{
                        background: reqItem.status === 'PENDING' ? '#fffbeb' : '#f8fafc',
                        border: reqItem.status === 'PENDING' ? '1px solid #fcd34d' : '1px solid #e2e8f0',
                        borderRadius: '10px',
                        padding: '12px 14px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '12px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ fontSize: '13.5px', flex: '1 1 320px' }}>
                        <div>
                          <strong>{st?.full_name || `HS #${reqItem.student_id}`}</strong>
                          {st?.group_number ? ` (Tổ ${st.group_number})` : ''} · Nghỉ <strong>{formatVNDate(reqItem.leave_date)}</strong> · <strong>{reqItem.session_label}</strong>
                        </div>
                        <div style={{ marginTop: '4px', color: '#334155' }}>Lý do: {reqItem.reason}</div>
                        {reqItem.teacher_reply && (
                          <div
                            style={{
                              marginTop: '6px',
                              padding: '6px 10px',
                              borderRadius: '8px',
                              background: reqItem.status === 'REJECTED' ? '#fef2f2' : '#f1f5f9',
                              borderLeft: `3px solid ${reqItem.status === 'REJECTED' ? '#dc2626' : '#0284c7'}`,
                              color: '#1e293b',
                              fontSize: '13px',
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: '10px',
                              flexWrap: 'wrap',
                            }}
                          >
                            <div style={{ flex: 1, minWidth: '200px', whiteSpace: 'pre-wrap' }}>
                              <strong>Phản hồi của GVCN:</strong> {reqItem.teacher_reply}
                            </div>
                            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                              <button
                                type="button"
                                disabled={isSavingLeaveReply}
                                onClick={() => {
                                  setReplyingLeaveId(reqItem.id)
                                  setLeaveReplyDraft(reqItem.teacher_reply || '')
                                }}
                                style={{
                                  padding: '2px 8px',
                                  borderRadius: '6px',
                                  border: '1px solid #0284c7',
                                  background: '#e0f2fe',
                                  color: '#0369a1',
                                  fontSize: '12px',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                }}
                              >
                                ✏️ Sửa
                              </button>
                              <button
                                type="button"
                                disabled={isSavingLeaveReply}
                                onClick={() => handleClearLeaveReply(reqItem)}
                                style={{
                                  padding: '2px 8px',
                                  borderRadius: '6px',
                                  border: '1px solid #fca5a5',
                                  background: '#fee2e2',
                                  color: '#b91c1c',
                                  fontSize: '12px',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                }}
                              >
                                🗑️ Xóa phản hồi
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {reqItem.status === 'PENDING' ? (
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                          <button
                            type="button"
                            className="primary-btn"
                            disabled={reviewingLeaveId === reqItem.id || isDeletingThis}
                            onClick={() => handleReviewLeaveRequest(reqItem, 'APPROVED')}
                            style={{ padding: '6px 12px', fontSize: '13px', background: '#16a34a' }}
                          >
                            ✓ Duyệt (khớp P)
                          </button>
                          <button
                            type="button"
                            disabled={reviewingLeaveId === reqItem.id || isDeletingThis}
                            onClick={() => handleReviewLeaveRequest(reqItem, 'REJECTED')}
                            style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #fca5a5', background: '#fee2e2', color: '#b91c1c', fontWeight: 600, fontSize: '13px', cursor: 'pointer' }}
                          >
                            ✕ Từ chối
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (replyingLeaveId === reqItem.id) {
                                setReplyingLeaveId(null)
                                setLeaveReplyDraft('')
                              } else {
                                setReplyingLeaveId(reqItem.id)
                                setLeaveReplyDraft(reqItem.teacher_reply || '')
                              }
                            }}
                            style={{
                              padding: '6px 12px',
                              borderRadius: '8px',
                              border: '1px solid #f59e0b',
                              background: replyingLeaveId === reqItem.id ? '#fef3c7' : '#fffbeb',
                              color: '#b45309',
                              fontWeight: 600,
                              fontSize: '13px',
                              cursor: 'pointer',
                            }}
                          >
                            {reqItem.teacher_reply ? '✏️ Sửa phản hồi' : '💬 Phản hồi'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setViewingLeaveRequest(reqItem)}
                            style={{
                              padding: '6px 12px',
                              borderRadius: '8px',
                              border: '1px solid #0284c7',
                              background: '#e0f2fe',
                              color: '#0369a1',
                              fontWeight: 600,
                              fontSize: '13px',
                              cursor: 'pointer',
                            }}
                          >
                            📄 Xem đơn
                          </button>
                          <button
                            type="button"
                            disabled={reviewingLeaveId === reqItem.id || isDeletingThis}
                            onClick={() => handleDeleteLeaveRequest(reqItem)}
                            style={{
                              padding: '6px 12px',
                              borderRadius: '8px',
                              border: '1px solid #dc2626',
                              background: '#fee2e2',
                              color: '#b91c1c',
                              fontWeight: 600,
                              fontSize: '13px',
                              cursor: 'pointer',
                            }}
                          >
                            {isDeletingThis ? 'Đang xóa...' : '🗑️ Xóa'}
                          </button>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                          <span
                            style={{
                              padding: '4px 10px',
                              borderRadius: '999px',
                              fontSize: '12px',
                              fontWeight: 700,
                              background: reqItem.status === 'APPROVED' ? '#dcfce7' : '#fee2e2',
                              color: reqItem.status === 'APPROVED' ? '#15803d' : '#b91c1c',
                            }}
                          >
                            {reqItem.status === 'APPROVED' ? '✓ Đã duyệt (P)' : '✕ Đã từ chối'}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              if (replyingLeaveId === reqItem.id) {
                                setReplyingLeaveId(null)
                                setLeaveReplyDraft('')
                              } else {
                                setReplyingLeaveId(reqItem.id)
                                setLeaveReplyDraft(reqItem.teacher_reply || '')
                              }
                            }}
                            style={{
                              padding: '6px 12px',
                              borderRadius: '8px',
                              border: '1px solid #f59e0b',
                              background: replyingLeaveId === reqItem.id ? '#fef3c7' : '#fffbeb',
                              color: '#b45309',
                              fontWeight: 600,
                              fontSize: '13px',
                              cursor: 'pointer',
                            }}
                          >
                            {reqItem.teacher_reply ? '✏️ Sửa phản hồi' : '💬 Phản hồi'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setViewingLeaveRequest(reqItem)}
                            style={{
                              padding: '6px 12px',
                              borderRadius: '8px',
                              border: '1px solid #0284c7',
                              background: '#e0f2fe',
                              color: '#0369a1',
                              fontWeight: 600,
                              fontSize: '13px',
                              cursor: 'pointer',
                            }}
                          >
                            📄 Xem đơn
                          </button>
                          <button
                            type="button"
                            disabled={isDeletingThis}
                            onClick={() => handleDeleteLeaveRequest(reqItem)}
                            style={{
                              padding: '6px 12px',
                              borderRadius: '8px',
                              border: '1px solid #dc2626',
                              background: '#fee2e2',
                              color: '#b91c1c',
                              fontWeight: 600,
                              fontSize: '13px',
                              cursor: 'pointer',
                            }}
                          >
                            {isDeletingThis ? 'Đang xóa...' : '🗑️ Xóa'}
                          </button>
                        </div>
                      )}

                      {replyingLeaveId === reqItem.id && (
                        <div
                          style={{
                            flexBasis: '100%',
                            marginTop: '8px',
                            paddingTop: '10px',
                            borderTop: '1px dashed #cbd5e1',
                          }}
                        >
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '8px' }}>
                            {[
                              'Chưa đủ thông tin xác nhận, phụ huynh/HS vui lòng liên hệ GVCN.',
                              'Đơn gửi trễ so với quy định lớp, đề nghị lưu ý thêm cho lần sau.',
                              'Chưa thể chấp nhận nghỉ buổi này, cần trao đổi trực tiếp với GVCN.',
                            ].map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => setLeaveReplyDraft(preset)}
                                style={{
                                  padding: '3px 8px',
                                  borderRadius: '999px',
                                  border: '1px solid #cbd5e1',
                                  background: '#ffffff',
                                  color: '#475569',
                                  fontSize: '12px',
                                  cursor: 'pointer',
                                }}
                              >
                                + {preset.slice(0, 32)}...
                              </button>
                            ))}
                          </div>
                          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                            <input
                              type="text"
                              value={leaveReplyDraft}
                              onChange={(e) => setLeaveReplyDraft(e.target.value)}
                              placeholder="Nhập lý do hoặc lời phản hồi gửi phụ huynh / học sinh..."
                              style={{
                                flex: '1 1 260px',
                                padding: '7px 10px',
                                borderRadius: '8px',
                                border: '1px solid #94a3b8',
                                fontSize: '13px',
                              }}
                            />
                            <button
                              type="button"
                              className="primary-btn"
                              disabled={isSavingLeaveReply}
                              onClick={() => handleSaveLeaveReply(reqItem)}
                              style={{ padding: '7px 14px', fontSize: '13px' }}
                            >
                              {isSavingLeaveReply ? 'Đang lưu...' : 'Lưu phản hồi'}
                            </button>
                            {reqItem.teacher_reply && (
                              <button
                                type="button"
                                disabled={isSavingLeaveReply}
                                onClick={() => handleClearLeaveReply(reqItem)}
                                style={{
                                  padding: '7px 12px',
                                  borderRadius: '8px',
                                  border: '1px solid #fca5a5',
                                  background: '#fee2e2',
                                  color: '#b91c1c',
                                  fontSize: '13px',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                }}
                              >
                                🗑️ Xóa phản hồi
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setReplyingLeaveId(null)
                                setLeaveReplyDraft('')
                              }}
                              style={{
                                padding: '7px 12px',
                                borderRadius: '8px',
                                border: '1px solid #cbd5e1',
                                background: '#f8fafc',
                                color: '#334155',
                                fontSize: '13px',
                                cursor: 'pointer',
                              }}
                            >
                              Hủy
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                  
                  )
                })}
            </div>
          )}
        </div>
      )}


      {activeTab === 'feedbacks' && activeClass && (
        <div className="panel" style={{ marginBottom: '20px', borderLeft: '4px solid #0284c7' }}>
          <div className="sub-nav" style={{ marginBottom: '14px', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h2 style={{ margin: 0 }}>💬 Ý kiến từ Học sinh &amp; Phụ huynh – Lớp {currentClassName} ({currentSchoolYear})</h2>
              <p className="subtitle" style={{ margin: '4px 0 0' }}>
                Tổng: <strong>{feedbacks.length}</strong> ý kiến · Chưa xử lý: <strong style={{ color: '#0369a1' }}>{unresolvedFeedbackCount}</strong>
              </p>
            </div>
            <div className="filter-bar" style={{ margin: 0 }}>
              <button type="button" className={feedbackFilter === 'ALL' ? 'filter-btn active' : 'filter-btn'} onClick={() => setFeedbackFilter('ALL')}>
                Tất cả ({feedbacks.length})
              </button>
              <button type="button" className={feedbackFilter === 'UNRESOLVED' ? 'filter-btn active' : 'filter-btn'} onClick={() => setFeedbackFilter('UNRESOLVED')}>
                Chưa xử lý ({unresolvedFeedbackCount})
              </button>
              <button type="button" className={feedbackFilter === 'RESOLVED' ? 'filter-btn active' : 'filter-btn'} onClick={() => setFeedbackFilter('RESOLVED')}>
                Đã xử lý ({feedbacks.length - unresolvedFeedbackCount})
              </button>
            </div>
          </div>

          {displayedFeedbacks.length === 0 ? (
            <div className="empty-cell" style={{ padding: '24px' }}>
              Chưa có ý kiến nào trong mục này.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {displayedFeedbacks.map((fb) => {
                const st = getStudentInfo(fb.student_id)
                const isReplyingThis = replyingFeedbackId === fb.id
                return (
                  <div
                    key={fb.id}
                    style={{
                      background: fb.is_resolved ? '#f8fafc' : '#f0f9ff',
                      border: fb.is_resolved ? '1px solid #e2e8f0' : '1px solid #7dd3fc',
                      borderRadius: '10px',
                      padding: '12px 14px',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '12px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ fontSize: '14px', flex: 1, minWidth: '240px' }}>
                        <div>
                          <strong>{fb.sender_role}</strong> của <strong>{st?.full_name || `HS #${fb.student_id}`}</strong>
                          {st?.group_number ? ` (Tổ ${st.group_number})` : ''} · <span style={{ color: '#64748b' }}>{formatVNDate(fb.feedback_date)}</span>
                        </div>
                        <div style={{ marginTop: '6px', color: '#0f172a', whiteSpace: 'pre-wrap' }}>{fb.message}</div>
                      </div>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          onClick={() => handleOpenReplyBox(fb)}
                          style={{
                            padding: '6px 12px',
                            borderRadius: '8px',
                            border: '1px solid #0284c7',
                            background: '#e0f2fe',
                            color: '#0369a1',
                            cursor: 'pointer',
                            fontSize: '13px',
                            fontWeight: 600,
                          }}
                        >
                          {fb.teacher_reply ? '✏️ Sửa trả lời' : '💬 Trả lời'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleFeedbackResolved(fb)}
                          style={{
                            padding: '6px 12px',
                            borderRadius: '8px',
                            border: '1px solid #cbd5e1',
                            background: fb.is_resolved ? '#dcfce7' : '#ffffff',
                            color: fb.is_resolved ? '#15803d' : '#334155',
                            cursor: 'pointer',
                            fontSize: '13px',
                            fontWeight: 600,
                          }}
                        >
                          {fb.is_resolved ? '✓ Đã xử lý' : 'Đánh dấu đã xử lý'}
                        </button>
                        <button type="button" className="danger-link" onClick={() => handleDeleteFeedback(fb)}>
                          Xóa
                        </button>
                      </div>
                    </div>

                    {fb.teacher_reply && !isReplyingThis && (
                      <div
                        style={{
                          marginTop: '10px',
                          padding: '8px 12px',
                          borderRadius: '8px',
                          background: '#f0fdf4',
                          borderLeft: '3px solid #16a34a',
                          fontSize: '13.5px',
                          color: '#14532d',
                        }}
                      >
                        <strong>👩‍🏫 GVCN đã phản hồi:</strong>{' '}
                        <span style={{ whiteSpace: 'pre-wrap' }}>{fb.teacher_reply}</span>
                      </div>
                    )}

                    {isReplyingThis && (
                      <form
                        onSubmit={(e) => handleSubmitFeedbackReply(e, fb)}
                        style={{
                          marginTop: '10px',
                          paddingTop: '10px',
                          borderTop: '1px dashed #cbd5e1',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px',
                        }}
                      >
                        <textarea
                          rows={2}
                          className="bulk-textarea"
                          placeholder={`Nhập lời phản hồi gửi phụ huynh / ${st?.full_name || 'học sinh'}...`}
                          value={replyDraftText}
                          onChange={(e) => setReplyDraftText(e.target.value)}
                          required
                        />
                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                          <button
                            type="submit"
                            className="primary-btn"
                            disabled={isSendingReply || !replyDraftText.trim()}
                            style={{ padding: '7px 14px', fontSize: '13px' }}
                          >
                            {isSendingReply ? 'Đang gửi...' : '📤 Gửi phản hồi'}
                          </button>
                          <button
                            type="button"
                            onClick={handleCancelReplyBox}
                            style={{
                              padding: '7px 12px',
                              borderRadius: '8px',
                              border: '1px solid #cbd5e1',
                              background: '#ffffff',
                              cursor: 'pointer',
                              fontSize: '13px',
                            }}
                          >
                            Hủy
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {activeTab === 'attendance' && activeClass && (
        <div className="panel" style={{ marginBottom: '20px' }}>
          <div className="sub-nav" style={{ marginBottom: '14px', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h2 style={{ margin: 0 }}>📅 Điểm danh &amp; chuyên cần (P / K) – Lớp {currentClassName} ({currentSchoolYear})</h2>
              <p className="subtitle" style={{ margin: '4px 0 0' }}><strong>P</strong> = Vắng có phép · <strong>K</strong> = Vắng không phép (không có tên trong danh sách vắng = đi học đầy đủ).</p>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
              <button type="button" className="nav-back-btn" onClick={handleRefreshAttendance} disabled={isRefreshingAttendance}>{isRefreshingAttendance ? 'Đang cập nhật...' : '🔄 Tải lại dữ liệu'}</button>
              <button type="button" className="primary-btn" onClick={handleExportAttendanceExcel}>📥 Xuất Excel {attViewMode === 'SUMMARY' ? 'tổng hợp kỳ' : `ngày ${formatVNDate(attFilterDate)}`}</button>
            </div>
          </div>

          <div className="filter-bar" style={{ marginBottom: '14px' }}>
            <button type="button" className={attViewMode === 'DAY' ? 'filter-btn active' : 'filter-btn'} onClick={() => setAttViewMode('DAY')}>📆 Chi tiết theo ngày</button>
            <button type="button" className={attViewMode === 'SUMMARY' ? 'filter-btn active' : 'filter-btn'} onClick={() => setAttViewMode('SUMMARY')}>📊 Tổng hợp tuần / tháng / khoảng ngày</button>
          </div>

          {attViewMode === 'DAY' ? (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px 14px', marginBottom: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <label style={{ fontWeight: 700, color: '#0f172a' }}>Chọn ngày:</label>
                  <input type="date" value={attFilterDate} onChange={(e) => { setAttFilterDate(e.target.value); setAttFilterSession('ALL') }} style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #0284c7', background: '#ffffff', fontWeight: 600 }} />
                  {attFilterDate !== todayStr && (
                    <button type="button" onClick={() => { setAttFilterDate(todayStr); setAttFilterSession('ALL') }} style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', cursor: 'pointer', fontSize: '13px', fontWeight: 600 }}>Hôm nay</button>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <label style={{ fontWeight: 600, color: '#334155' }}>Lọc theo tổ:</label>
                  <select value={attFilterGroup} onChange={(e) => setAttFilterGroup(e.target.value)} style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff' }}>
                    <option value="ALL">Tất cả ({groupCount} tổ)</option>
                    {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => <option key={num} value={String(num)}>Tổ {num}</option>)}
                  </select>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <label style={{ fontWeight: 600, color: '#334155' }}>Buổi / Tiết:</label>
                  <select value={attFilterSession} onChange={(e) => setAttFilterSession(e.target.value)} style={{ padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff' }}>
                    <option value="ALL">Tất cả buổi/tiết ({dailyAttendanceAll.length})</option>
                    {dailySessionOptions.map((ses) => <option key={ses} value={ses}>{ses}</option>)}
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', marginBottom: '16px' }}>
                <div style={{ background: '#f1f5f9', border: '1px solid #cbd5e1', borderRadius: '10px', padding: '12px 14px' }}>
                  <div style={{ fontSize: '13px', color: '#475569' }}>Tổng lượt vắng ngày {formatVNDate(attFilterDate)}</div>
                  <div style={{ fontSize: '22px', fontWeight: 800, color: '#0f172a', marginTop: '4px' }}>{dailyAttendanceAll.length} lượt</div>
                </div>
                <div style={{ background: '#e0f2fe', border: '1px solid #7dd3fc', borderRadius: '10px', padding: '12px 14px' }}>
                  <div style={{ fontSize: '13px', color: '#0369a1', fontWeight: 600 }}>Vắng có phép (P)</div>
                  <div style={{ fontSize: '22px', fontWeight: 800, color: '#0369a1', marginTop: '4px' }}>{dailyPCount} lượt</div>
                </div>
                <div style={{ background: '#fee2e2', border: '1px solid #fca5a5', borderRadius: '10px', padding: '12px 14px' }}>
                  <div style={{ fontSize: '13px', color: '#b91c1c', fontWeight: 600 }}>Vắng không phép (K)</div>
                  <div style={{ fontSize: '22px', fontWeight: 800, color: '#b91c1c', marginTop: '4px' }}>{dailyKCount} lượt</div>
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }}>
                {attendanceGroupSummary.map((g) => (
                  <span key={g.groupNumber} style={{ padding: '6px 12px', borderRadius: '999px', fontSize: '13px', fontWeight: 600, background: g.total === 0 ? '#dcfce7' : '#fffbeb', color: g.total === 0 ? '#15803d' : '#92400e', border: g.total === 0 ? '1px solid #86efac' : '1px solid #fcd34d' }}>
                    Tổ {g.groupNumber}: {g.total === 0 ? 'Đủ sĩ số' : `P: ${g.pCount}, K: ${g.kCount}`}
                  </span>
                ))}
              </div>

              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th style={{ width: '56px' }}>STT</th>
                      <th>Học sinh vắng</th>
                      <th style={{ width: '90px' }}>Tổ</th>
                      <th style={{ width: '130px' }}>Buổi / Tiết</th>
                      <th style={{ width: '190px' }}>Trạng thái vắng</th>
                      <th>Người ghi nhận</th>
                      <th style={{ width: '90px' }}>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayedAttendanceLogs.length === 0 ? (
                      <tr><td colSpan="7" className="empty-cell">Không có học sinh nào vắng trong ngày {formatVNDate(attFilterDate)} theo điều kiện đang lọc.</td></tr>
                    ) : (
                      displayedAttendanceLogs.map((att, idx) => {
                        const st = getStudentInfo(att.student_id)
                        const grp = st ? st.group_number : att.group_number
                        const isPermitted = att.status === 'P'
                        return (
                          <tr key={att.id}>
                            <td>{idx + 1}</td>
                            <td><strong>{st ? st.full_name : `HS #${att.student_id}`}</strong></td>
                            <td>{grp ? `Tổ ${grp}` : '—'}</td>
                            <td>{att.session_label || 'Buổi sáng'}</td>
                            <td>
                              <span style={{ display: 'inline-block', padding: '4px 10px', borderRadius: '999px', fontWeight: 700, fontSize: '13px', background: isPermitted ? '#e0f2fe' : '#fee2e2', color: isPermitted ? '#0369a1' : '#b91c1c' }}>
                                {isPermitted ? 'P – Vắng có phép' : 'K – Vắng không phép'}
                              </span>
                            </td>
                            <td>{getProfileLabel(att.recorded_by)}</td>
                            <td><button type="button" className="danger-link" onClick={() => handleDeleteAttendanceLog(att)}>Xóa</button></td>
                          </tr>
                        )
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px 14px', marginBottom: '14px' }}>
                <div className="filter-bar" style={{ margin: 0 }}>
                  <button type="button" className={attSummaryRange === 'THIS_WEEK' ? 'filter-btn active' : 'filter-btn'} onClick={() => handleSelectAttSummaryPreset('THIS_WEEK')}>Tuần này</button>
                  <button type="button" className={attSummaryRange === 'THIS_MONTH' ? 'filter-btn active' : 'filter-btn'} onClick={() => handleSelectAttSummaryPreset('THIS_MONTH')}>Tháng này</button>
                  <button type="button" className={attSummaryRange === 'ALL' ? 'filter-btn active' : 'filter-btn'} onClick={() => handleSelectAttSummaryPreset('ALL')}>Tất cả</button>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                  <label style={{ fontSize: '14px', fontWeight: 600, color: '#334155' }}>Từ ngày:</label>
                  <input type="date" value={attStartDate} onChange={(e) => { setAttStartDate(e.target.value); setAttSummaryRange('CUSTOM') }} style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#ffffff' }} />
                  <label style={{ fontSize: '14px', fontWeight: 600, color: '#334155' }}>Đến ngày:</label>
                  <input type="date" value={attEndDate} onChange={(e) => { setAttEndDate(e.target.value); setAttSummaryRange('CUSTOM') }} style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#ffffff' }} />
                  <select value={attFilterGroup} onChange={(e) => setAttFilterGroup(e.target.value)} style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff' }}>
                    <option value="ALL">Tất cả các tổ</option>
                    {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => <option key={num} value={String(num)}>Tổ {num}</option>)}
                  </select>
                </div>
              </div>

              <div style={{ fontSize: '14px', color: '#475569', marginBottom: '12px' }}>
                📌 Kỳ tổng hợp: <strong>{attSummaryLabel}</strong> · Tổng vắng: <strong>{summaryTotalP + summaryTotalK}</strong> lượt (<strong style={{ color: '#0369a1' }}>P: {summaryTotalP}</strong> · <strong style={{ color: '#b91c1c' }}>K: {summaryTotalK}</strong>)
              </div>

              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th style={{ width: '56px' }}>STT</th>
                      <th>Họ và tên</th>
                      <th style={{ width: '85px' }}>Tổ</th>
                      <th style={{ width: '115px' }}>Vắng phép (P)</th>
                      <th style={{ width: '135px' }}>Vắng không phép (K)</th>
                      <th style={{ width: '105px' }}>Tổng vắng</th>
                      <th>Chi tiết ngày &amp; buổi vắng</th>
                    </tr>
                  </thead>
                  <tbody>
                    {studentAttendanceSummary.map((item, idx) => (
                      <tr key={item.id} style={item.kCount > 0 ? { background: '#fef2f2' } : undefined}>
                        <td>{idx + 1}</td>
                        <td><strong>{item.full_name}</strong></td>
                        <td>Tổ {item.group_number}</td>
                        <td><strong style={{ color: item.pCount > 0 ? '#0369a1' : '#64748b' }}>{item.pCount}</strong></td>
                        <td><strong style={{ color: item.kCount > 0 ? '#b91c1c' : '#64748b' }}>{item.kCount}</strong></td>
                        <td><strong>{item.totalAbsent}</strong></td>
                        <td style={{ fontSize: '13px', color: '#334155' }}>{item.detailText}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {activeTab === 'classes' && (
        <>
          <div className="panel" style={{ marginBottom: '20px' }}>
            <h2>➕ Tạo lớp mới cho năm học</h2>
            <p className="subtitle" style={{ marginBottom: '14px' }}>
              Chọn năm học và đặt tên lớp theo quy ước <strong>Khối / Số lớp</strong> (ví dụ: <strong>6/1, 6/2, 7/5, 8/3, 9/4</strong>). Hệ thống tự tạo Mã lớp riêng cho từng lớp.
            </p>
            <form onSubmit={handleCreateClass} className="inline-form">
              <select value={newClassYear} onChange={(e) => setNewClassYear(e.target.value)}>
                {SCHOOL_YEAR_OPTIONS.map((yr) => <option key={yr} value={yr}>Năm học {yr}</option>)}
                <option value="CUSTOM">Nhập năm học khác...</option>
              </select>
              {newClassYear === 'CUSTOM' && (
                <input type="text" placeholder="VD: 2035-2036 *" value={customNewYear} onChange={(e) => setCustomNewYear(e.target.value)} style={{ maxWidth: '150px' }} required />
              )}
              <select value={newClassGrade} onChange={(e) => setNewClassGrade(e.target.value)} style={{ maxWidth: '120px' }}>
                <option value="6">Khối 6</option>
                <option value="7">Khối 7</option>
                <option value="8">Khối 8</option>
                <option value="9">Khối 9</option>
              </select>
              <input type="number" min={1} max={30} value={newClassNumber} onChange={(e) => setNewClassNumber(e.target.value)} placeholder="Số lớp *" style={{ maxWidth: '110px' }} required />
              <select value={newClassGroups} onChange={(e) => setNewClassGroups(Number(e.target.value))} style={{ maxWidth: '130px' }}>
                {[2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n} tổ học tập</option>)}
              </select>
              <button type="submit" className="primary-btn" disabled={isCreatingClass}>{isCreatingClass ? 'Đang tạo...' : `+ Tạo lớp ${previewNewClassName}`}</button>
            </form>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', marginTop: '10px', fontSize: '14px', color: '#334155', cursor: 'pointer' }}>
              <input type="checkbox" checked={activateNewClass} onChange={(e) => setActivateNewClass(e.target.checked)} style={{ width: '16px', height: '16px' }} />
              Chuyển sang làm lớp đang hoạt động ngay sau khi tạo
            </label>
          </div>

          <div className="panel">
            <h2>🏫 Danh sách các Năm học &amp; Lớp của Thầy/Cô ({allClasses.length})</h2>
            {editingClassId && (
              <div style={{ background: '#f0f9ff', border: '1px solid #7dd3fc', borderRadius: '10px', padding: '14px', marginBottom: '16px' }}>
                <strong style={{ display: 'block', marginBottom: '10px', color: '#0369a1' }}>✏️ Chỉnh sửa Năm học, Tên lớp &amp; Mã lớp:</strong>
                <form onSubmit={handleSaveEditClass} className="inline-form">
                  <input type="text" list="edit-school-year-list" value={editClassYear} onChange={(e) => setEditClassYear(e.target.value)} style={{ maxWidth: '150px' }} required />
                  <datalist id="edit-school-year-list">
                    {SCHOOL_YEAR_OPTIONS.map((yr) => <option key={yr} value={yr} />)}
                  </datalist>
                  <select value={editClassGrade} onChange={(e) => setEditClassGrade(e.target.value)} style={{ maxWidth: '110px' }}>
                    <option value="6">Khối 6</option><option value="7">Khối 7</option><option value="8">Khối 8</option><option value="9">Khối 9</option>
                  </select>
                  <input type="number" min={1} max={30} value={editClassNumber} onChange={(e) => setEditClassNumber(e.target.value)} style={{ maxWidth: '90px' }} required />
                  <select value={editClassGroups} onChange={(e) => setEditClassGroups(Number(e.target.value))} style={{ maxWidth: '110px' }}>
                    {[2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n} tổ</option>)}
                  </select>
                  <input type="text" value={editClassCode} onChange={(e) => setEditClassCode(e.target.value.toUpperCase())} style={{ maxWidth: '130px', textTransform: 'uppercase', fontWeight: 600 }} required />
                  <button type="submit" className="primary-btn" disabled={isUpdatingClass}>{isUpdatingClass ? 'Đang lưu...' : 'Lưu thay đổi'}</button>
                  <button type="button" onClick={() => setEditingClassId(null)} style={{ padding: '10px 14px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', cursor: 'pointer' }}>Hủy</button>
                </form>
              </div>
            )}

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr><th>STT</th><th>Năm học</th><th>Tên lớp</th><th>Mã lớp &amp; Link</th><th>Số tổ</th><th>Trạng thái</th><th>Thao tác</th></tr>
                </thead>
                <tbody>
                  {allClasses.length === 0 ? (
                    <tr><td colSpan="7" className="empty-cell">Chưa có lớp nào. Hãy tạo lớp đầu tiên ở khung phía trên.</td></tr>
                  ) : (
                    allClasses.map((cls, idx) => (
                      <tr key={cls.id} style={cls.is_active ? { background: '#f0fdf4' } : undefined}>
                        <td>{idx + 1}</td>
                        <td><strong>{cls.school_year || '2026-2027'}</strong></td>
                        <td><strong>Lớp {cls.name}</strong></td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <code style={{ background: '#e0f2fe', color: '#0369a1', padding: '3px 8px', borderRadius: '6px', fontWeight: 700, fontSize: '13px' }}>{cls.class_code || '—'}</code>
                            {cls.class_code && (
                              <button type="button" onClick={() => handleCopyClassLink(cls)} style={{ padding: '3px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#334155', cursor: 'pointer', fontSize: '12px', fontWeight: 600 }}>🔗 Copy link</button>
                            )}
                          </div>
                        </td>
                        <td>{cls.groups_count || 4} tổ</td>
                        <td>
                          {cls.is_active ? (
                            <span style={{ display: 'inline-block', padding: '5px 12px', borderRadius: '999px', background: '#dcfce7', color: '#15803d', fontWeight: 700, fontSize: '13px' }}>✓ Đang hoạt động</span>
                          ) : (
                            <button type="button" disabled={isSwitchingClass} onClick={() => handleActivateClass(cls)} style={{ padding: '6px 12px', borderRadius: '8px', border: '1px solid #0284c7', background: '#e0f2fe', color: '#0369a1', fontWeight: 600, cursor: 'pointer', fontSize: '13px' }}>🔄 Chọn làm lớp hiện tại</button>
                          )}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                            <button type="button" onClick={() => handleStartEditClass(cls)} style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #0284c7', background: '#e0f2fe', color: '#0369a1', cursor: 'pointer', fontWeight: 600 }}>Sửa</button>
                            {(!cls.is_active || allClasses.length === 1) && (
                              <button type="button" className="danger-link" onClick={() => handleDeleteClass(cls)}>Xóa</button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {activeTab === 'students' && activeClass && (
        <div className="panel">
          <div className="sub-nav" style={{ marginBottom: '16px' }}>
            <h2 style={{ margin: 0 }}>Danh sách học sinh – Lớp {currentClassName} ({currentSchoolYear})</h2>
            <button type="button" className="tab-btn active" onClick={() => setShowBulkImport((prev) => !prev)}>
              {showBulkImport ? '✕ Đóng khung nhập nhanh' : '📥 Nhập từ Excel / Dán nhiều HS'}
            </button>
          </div>

          {showBulkImport && (
            <div className="bulk-box">
              <div className="bulk-actions">
                <label className="primary-btn" style={{ display: 'inline-block' }}>
                  📂 Chọn file Excel (.xlsx, .csv)
                  <input type="file" accept=".xlsx,.xls,.csv" onChange={handleExcelUpload} style={{ display: 'none' }} />
                </label>
                <button type="button" className="nav-back-btn" onClick={handleDownloadTemplate}>📄 Tải file Excel mẫu</button>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span>Tổ mặc định:</span>
                  <select value={defaultBulkGroup} onChange={(e) => { const g = Number(e.target.value); setDefaultBulkGroup(g); if (pasteText) handleParsePaste(pasteText, g) }} style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1' }}>
                    {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => <option key={num} value={num}>Tổ {num}</option>)}
                  </select>
                </div>
              </div>
              <textarea rows={5} className="bulk-textarea" placeholder={'Họ tên | Giới tính | Tổ | Vai trò'} value={pasteText} onChange={(e) => handleParsePaste(e.target.value)} />
              {bulkPreview.length > 0 && (
                <div style={{ marginTop: '14px' }}>
                  <div className="sub-nav" style={{ marginBottom: '10px' }}>
                    <strong>Xem trước: {bulkPreview.length} học sinh</strong>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button type="button" className="nav-back-btn" onClick={() => { setBulkPreview([]); setPasteText('') }}>Xóa nháp</button>
                      <button type="button" className="primary-btn" disabled={isBulkSaving} onClick={handleSaveBulkStudents}>{isBulkSaving ? 'Đang lưu...' : `✓ Lưu tất cả (${bulkPreview.length} HS)`}</button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          <form onSubmit={handleAddStudent} className="inline-form">
            <input type="text" placeholder="Họ và tên học sinh *" value={fullName} onChange={(e) => setFullName(e.target.value)} required />
            <input type="text" placeholder="Mã HS (không bắt buộc)" value={studentCode} onChange={(e) => setStudentCode(e.target.value)} />
            <select value={gender} onChange={(e) => setGender(e.target.value)}><option value="Nam">Nam</option><option value="Nữ">Nữ</option></select>
            <select value={groupNumber} onChange={(e) => setGroupNumber(Number(e.target.value))}>
              {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => <option key={num} value={num}>Tổ {num}</option>)}
            </select>
            <select value={groupRole} onChange={(e) => setGroupRole(e.target.value)}>
              {roleOptions.map((role) => <option key={role} value={role}>{role}</option>)}
            </select>
            <button type="submit" className="primary-btn" disabled={isSaving}>{isSaving ? 'Đang lưu...' : '+ Thêm học sinh'}</button>
          </form>

          <div className="sub-nav" style={{ marginBottom: '12px', flexWrap: 'wrap', gap: '10px' }}>
            <div className="filter-bar" style={{ margin: 0 }}>
              <button type="button" className={filterGroup === 'ALL' ? 'filter-btn active' : 'filter-btn'} onClick={() => setFilterGroup('ALL')}>Tất cả ({students.length})</button>
              {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => (
                <button key={num} type="button" className={filterGroup === String(num) ? 'filter-btn active' : 'filter-btn'} onClick={() => setFilterGroup(String(num))}>Tổ {num} ({students.filter((s) => s.group_number === num).length})</button>
              ))}
            </div>
            {selectedStudentIds.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', background: '#fef2f2', border: '1px solid #fecaca', padding: '6px 12px', borderRadius: '10px' }}>
                <span style={{ color: '#991b1b', fontWeight: 600, fontSize: '14px' }}>Đã chọn {selectedStudentIds.length} HS</span>
                <button type="button" onClick={() => setSelectedStudentIds([])} style={{ padding: '5px 10px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#ffffff', cursor: 'pointer', fontSize: '13px' }}>Bỏ chọn</button>
                <button type="button" disabled={isBulkDeleting} onClick={handleBulkDeleteStudents} style={{ padding: '6px 12px', borderRadius: '6px', border: 'none', background: '#dc2626', color: '#ffffff', fontWeight: 600, cursor: 'pointer', fontSize: '13px' }}>{isBulkDeleting ? 'Đang xóa...' : `🗑️ Xóa đã chọn (${selectedStudentIds.length})`}</button>
              </div>
            )}
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: '40px', textAlign: 'center' }}><input type="checkbox" checked={allFilteredSelected} onChange={handleToggleSelectAllFiltered} style={{ width: '16px', height: '16px', cursor: 'pointer' }} /></th>
                  <th>STT</th><th>Họ và tên</th><th>Giới tính</th><th>Tổ</th><th>Vai trò</th><th>Mật khẩu HS</th><th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filteredStudents.length === 0 ? (
                  <tr><td colSpan="8" className="empty-cell">Chưa có học sinh nào.</td></tr>
                ) : (
                  filteredStudents.map((st, idx) => {
                    const isFemale = st.gender === 'Nữ'
                    const currentRole = st.group_role || 'Thành viên'
                    const isChecked = selectedStudentIds.includes(st.id)
                    const hasCustomPwd = Boolean(st.member_password && String(st.member_password).trim())
                    return (
                      <tr key={st.id} style={isChecked ? { background: '#fef2f2' } : undefined}>
                        <td style={{ textAlign: 'center' }}><input type="checkbox" checked={isChecked} onChange={() => handleToggleSelectStudent(st.id)} style={{ width: '16px', height: '16px', cursor: 'pointer' }} /></td>
                        <td>{idx + 1}</td>
                        <td><strong>{st.full_name}</strong></td>
                        <td>
                          <button type="button" onClick={() => handleUpdateStudentField(st, 'gender', isFemale ? 'Nam' : 'Nữ')} style={{ padding: '5px 12px', borderRadius: '999px', border: isFemale ? '1px solid #f9a8d4' : '1px solid #7dd3fc', background: isFemale ? '#fce7f3' : '#e0f2fe', color: isFemale ? '#be185d' : '#0369a1', fontWeight: 600, cursor: 'pointer', minWidth: '64px' }}>
                            {isFemale ? 'Nữ' : 'Nam'}
                          </button>
                        </td>
                        <td>
                          <select value={st.group_number} onChange={(e) => handleUpdateStudentField(st, 'group_number', Number(e.target.value))} style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#ffffff', cursor: 'pointer' }}>
                            {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => <option key={num} value={num}>Tổ {num}</option>)}
                          </select>
                        </td>
                        <td>
                          <select value={currentRole} onChange={(e) => handleUpdateStudentField(st, 'group_role', e.target.value)} style={{ padding: '6px 10px', borderRadius: '8px', border: currentRole === 'Tổ trưởng' ? '1px solid #f59e0b' : currentRole === 'Tổ phó' ? '1px solid #38bdf8' : '1px solid #cbd5e1', background: currentRole === 'Tổ trưởng' ? '#fef3c7' : currentRole === 'Tổ phó' ? '#f0f9ff' : '#ffffff', fontWeight: currentRole !== 'Thành viên' ? 600 : 400, cursor: 'pointer' }}>
                            {!roleOptions.includes(currentRole) && <option value={currentRole}>{currentRole}</option>}
                            {roleOptions.map((role) => <option key={role} value={role}>{role}</option>)}
                          </select>
                        </td>
                        <td>
                          {hasCustomPwd ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                              <span style={{ padding: '3px 8px', borderRadius: '999px', background: '#fef3c7', color: '#b45309', fontSize: '12px', fontWeight: 600 }}>
                                🔒 Đã đổi riêng
                              </span>
                              <button
                                type="button"
                                disabled={resettingStudentId === st.id}
                                onClick={() => handleResetStudentPassword(st)}
                                style={{
                                  padding: '4px 9px',
                                  borderRadius: '6px',
                                  border: '1px solid #0284c7',
                                  background: '#e0f2fe',
                                  color: '#0369a1',
                                  fontSize: '12px',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                }}
                              >
                                {resettingStudentId === st.id ? 'Đang đặt...' : '↺ Đặt lại MK'}
                              </button>
                            </div>
                          ) : (
                            <span style={{ fontSize: '12.5px', color: '#64748b' }}>MK chung lớp</span>
                          )}
                        </td>
                        <td><button type="button" className="danger-link" onClick={() => handleDeleteStudent(st)}>Xóa</button></td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'criteria' && (
        <div className="panel">
          <div className="sub-nav" style={{ marginBottom: '12px', flexWrap: 'wrap', gap: '10px' }}>
            <h2 style={{ margin: 0 }}>Tiêu chí rèn luyện riêng của Thầy/Cô ({criteria.length} tiêu chí)</h2>
            {criteria.length > 0 && (
              <button type="button" className="nav-back-btn" disabled={isCloningCriteria} onClick={handleDuplicateAllCriteria}>{isCloningCriteria ? 'Đang sao chép...' : '📋 Nhân bản bộ tiêu chí'}</button>
            )}
          </div>
          <form onSubmit={handleAddCriteria} className="inline-form">
            <input type="text" placeholder="Tên tiêu chí mới *" value={newCriterionName} onChange={(e) => setNewCriterionName(e.target.value)} required />
            <select value={newCriterionType} onChange={(e) => setNewCriterionType(e.target.value)}><option value="PLUS">Cộng điểm (+)</option><option value="MINUS">Trừ điểm (-)</option></select>
            <input type="number" min={1} max={100} value={newCriterionPoints} onChange={(e) => setNewCriterionPoints(e.target.value)} style={{ maxWidth: '100px' }} required />
            <input type="text" list="criterion-unit-suggestions" placeholder="Đơn vị" value={newCriterionUnit} onChange={(e) => setNewCriterionUnit(e.target.value)} style={{ maxWidth: '150px' }} />
            <datalist id="criterion-unit-suggestions"><option value="lần" /><option value="môn" /><option value="ngày" /><option value="hoạt động" /><option value="tiết" /></datalist>
            <button type="submit" className="primary-btn" disabled={isAddingCriterion}>{isAddingCriterion ? 'Đang thêm...' : '+ Thêm tiêu chí'}</button>
          </form>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>STT</th><th>Tên tiêu chí</th><th>Điểm</th><th>Đơn vị</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
              <tbody>
                {criteria.map((c, idx) => (
                  <tr key={c.id} className={!c.is_active ? 'row-inactive' : ''}>
                    <td>{idx + 1}</td>
                    <td><strong>{c.criterion_name}</strong></td>
                    <td><span className={c.points >= 0 ? 'point-plus' : 'point-minus'}>{c.points > 0 ? `+${c.points}` : c.points}</span></td>
                    <td>{c.unit || 'lần'}</td>
                    <td><button type="button" className={c.is_active ? 'toggle-on' : 'toggle-off'} onClick={() => handleToggleCriteria(c)}>{c.is_active ? 'Đang dùng' : 'Đã tắt'}</button></td>
                    <td><button type="button" className="danger-link" onClick={() => handleDeleteCriteria(c)}>Xóa</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeTab === 'leaders' && activeClass && (
        <>
          <div className="panel" style={{ marginBottom: '20px', borderLeft: '4px solid #d97706' }}>
            <div className="sub-nav" style={{ marginBottom: '8px', flexWrap: 'wrap', gap: '8px' }}>
              <h2 style={{ margin: 0 }}>🔑 Mật khẩu chung – Cổng Thành viên (Lớp {currentClassName} · Mã lớp: {currentClassCode})</h2>
              {currentClassCode && <button type="button" className="nav-back-btn" onClick={() => handleCopyClassLink(activeClass)}>🔗 Sao chép link gửi lớp</button>}
            </div>
            <form onSubmit={handleSaveMemberPassword} className="inline-form">
              <input type="text" placeholder="Mật khẩu chung (>= 4 ký tự) *" value={memberPasswordInput} onChange={(e) => setMemberPasswordInput(e.target.value)} style={{ maxWidth: '260px', fontWeight: 600 }} required />
              <button type="submit" className="primary-btn" disabled={isSavingMemberPassword} style={{ background: '#d97706' }}>{isSavingMemberPassword ? 'Đang lưu...' : '💾 Lưu mật khẩu chung'}</button>
            </form>
          </div>

          <div className="panel" style={{ marginBottom: '20px' }}>
            <h2>➕ Tạo tài khoản Tổ trưởng mới</h2>
            <form onSubmit={handleCreateLeaderAccount} className="inline-form">
              <input
                type="text" list="student-name-suggestions" placeholder="Họ và tên Tổ trưởng *" value={newLeaderName}
                onChange={(e) => {
                  const val = e.target.value
                  setNewLeaderName(val)
                  const matched = students.find((s) => s.full_name === val)
                  if (matched) setNewLeaderGroup(groupCount > 1 ? (matched.group_number % groupCount) + 1 : matched.group_number)
                }}
                required
              />
              <datalist id="student-name-suggestions">{students.map((st) => <option key={st.id} value={st.full_name} />)}</datalist>
              <input type="text" placeholder="Mật khẩu (>= 6 ký tự) *" value={newLeaderPassword} onChange={(e) => setNewLeaderPassword(e.target.value)} required />
              <select value={newLeaderGroup} onChange={(e) => setNewLeaderGroup(Number(e.target.value))}>
                {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => <option key={num} value={num}>Chấm cho Tổ {num}</option>)}
              </select>
              <button type="submit" className="primary-btn" disabled={isCreatingLeader}>{isCreatingLeader ? 'Đang tạo...' : '+ Tạo & Gán tổ'}</button>
            </form>
          </div>

          <div className="panel">
            <div className="sub-nav" style={{ marginBottom: '14px', flexWrap: 'wrap', gap: '10px' }}>
              <h2 style={{ margin: 0 }}>👥 Phân công chấm chéo Ban cán sự – Lớp {currentClassName} ({currentSchoolYear})</h2>
              {assignments.length > 0 && groupCount > 1 && (
                <button type="button" className="primary-btn" disabled={isRotatingAssignments} onClick={handleRotateCrossGrading}>{isRotatingAssignments ? 'Đang xoay vòng...' : '🔄 Xoay vòng chấm chéo'}</button>
              )}
            </div>
            {profiles.length > 0 && (
              <form onSubmit={handleAssignLeader} className="inline-form">
                <select value={selectedLeaderId} onChange={(e) => setSelectedLeaderId(e.target.value)} required>
                  {profiles.map((p) => {
                    const matched = students.find((s) => s.full_name.trim().toLowerCase() === (p.full_name || '').trim().toLowerCase())
                    return <option key={p.id} value={p.id}>{p.full_name || p.email || p.id}{matched ? ` (Thuộc Tổ ${matched.group_number})` : ''}</option>
                  })}
                </select>
                <select value={assignGroupNumber} onChange={(e) => setAssignGroupNumber(Number(e.target.value))}>
                  {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => <option key={num} value={num}>Chấm cho Tổ {num}</option>)}
                </select>
                <button type="submit" className="primary-btn" disabled={isAssignSaving}>{isAssignSaving ? 'Đang lưu...' : '+ Gán / Cập nhật tổ'}</button>
              </form>
            )}
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>STT</th><th>Ban cán sự</th><th>Thuộc tổ</th><th>Chấm điểm cho tổ</th><th>Mật khẩu BCS</th><th>Thao tác</th></tr></thead>
                <tbody>
                  {displayedAssignments.length === 0 ? (
                    <tr><td colSpan="6" className="empty-cell">Chưa có phân công nào.</td></tr>
                  ) : (
                    displayedAssignments.map((a, idx) => {
                      const matchedStudent = getStudentByProfile(a.user_id)
                      const ownGroup = matchedStudent ? matchedStudent.group_number : null
                      const isSelfGrading = ownGroup != null && ownGroup === a.assigned_group
                      const isCrossGrading = ownGroup != null && ownGroup !== a.assigned_group
                      return (
                        <tr key={a.id}>
                          <td>{idx + 1}</td>
                          <td><strong>{getProfileLabel(a.user_id)}</strong></td>
                          <td>{matchedStudent ? `Tổ ${matchedStudent.group_number}` : 'Ngoài DS lớp'}</td>
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <select value={a.assigned_group} onChange={(e) => handleChangeAssignedGroup(a, e.target.value)} style={{ padding: '6px 10px', borderRadius: '8px', border: isSelfGrading ? '1px solid #f59e0b' : '1px solid #0284c7', background: isSelfGrading ? '#fffbeb' : '#f0f9ff', fontWeight: 600 }}>
                                {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => <option key={num} value={num}>Chấm Tổ {num}</option>)}
                              </select>
                              {isCrossGrading && <span style={{ padding: '3px 9px', borderRadius: '999px', background: '#dcfce7', color: '#15803d', fontSize: '12px', fontWeight: 600 }}>🔀 Chấm chéo</span>}
                              {isSelfGrading && <span style={{ padding: '3px 9px', borderRadius: '999px', background: '#fef3c7', color: '#b45309', fontSize: '12px', fontWeight: 600 }}>⚠️ Tự chấm tổ mình</span>}
                            </div>
                          </td>
                          <td>
                            <button
                              type="button"
                              disabled={resettingLeaderUserId === a.user_id}
                              onClick={() => handleResetLeaderPassword(a.user_id)}
                              style={{
                                padding: '5px 10px',
                                borderRadius: '6px',
                                border: '1px solid #0284c7',
                                background: '#e0f2fe',
                                color: '#0369a1',
                                fontSize: '12px',
                                fontWeight: 600,
                                cursor: 'pointer',
                              }}
                            >
                              {resettingLeaderUserId === a.user_id ? 'Đang đặt...' : '↺ Đặt lại MK (123456)'}
                            </button>
                          </td>
                          <td><button type="button" className="danger-link" onClick={() => handleRevokeAssignment(a)}>Thu hồi quyền</button></td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {activeTab === 'ranking' && activeClass && (
        <>
          <div className="panel" style={{ marginBottom: '24px' }}>
            <div className="sub-nav" style={{ marginBottom: '12px', flexWrap: 'wrap', gap: '10px' }}>
              <h2 style={{ margin: 0 }}>🏆 Bảng xếp hạng thi đua {groupCount} tổ – Lớp {currentClassName} ({currentSchoolYear})</h2>
              <button type="button" className="primary-btn" onClick={handleExportRankingExcel}>📥 Xuất báo cáo Excel (4 sheet)</button>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px 14px', marginBottom: '14px' }}>
              <div className="filter-bar" style={{ margin: 0 }}>
                <button type="button" className={timeFilter === 'ALL' ? 'filter-btn active' : 'filter-btn'} onClick={() => handleSelectPresetTime('ALL')}>Tất cả</button>
                <button type="button" className={timeFilter === 'TODAY' ? 'filter-btn active' : 'filter-btn'} onClick={() => handleSelectPresetTime('TODAY')}>Hôm nay</button>
                <button type="button" className={timeFilter === 'THIS_WEEK' ? 'filter-btn active' : 'filter-btn'} onClick={() => handleSelectPresetTime('THIS_WEEK')}>Tuần này</button>
                <button type="button" className={timeFilter === 'THIS_MONTH' ? 'filter-btn active' : 'filter-btn'} onClick={() => handleSelectPresetTime('THIS_MONTH')}>Tháng này</button>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', padding: '4px 10px', borderRadius: '8px', border: timeFilter === 'CUSTOM' ? '1px solid #0284c7' : '1px solid #cbd5e1', background: timeFilter === 'CUSTOM' ? '#e0f2fe' : '#ffffff' }}>
                <label style={{ fontSize: '14px', fontWeight: 600 }}>Từ ngày:</label>
                <input type="date" value={customStartDate} onChange={(e) => { setCustomStartDate(e.target.value); setTimeFilter('CUSTOM') }} />
                <label style={{ fontSize: '14px', fontWeight: 600 }}>Đến ngày:</label>
                <input type="date" value={customEndDate} onChange={(e) => { setCustomEndDate(e.target.value); setTimeFilter('CUSTOM') }} />
              </div>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Xếp hạng</th><th>Tổ</th><th>Sĩ số</th><th>Điểm cộng</th><th>Điểm trừ</th><th>Tổng điểm</th></tr></thead>
                <tbody>
                  {groupRanking.map((g, idx) => (
                    <tr key={g.groupNumber}>
                      <td><strong>{rankBadges[idx] || `Hạng ${idx + 1}`}</strong></td>
                      <td><strong>Tổ {g.groupNumber}</strong></td>
                      <td>{g.memberCount} HS</td>
                      <td><span className="point-plus">+{g.plus}</span></td>
                      <td><span className="point-minus">{g.minus}</span></td>
                      <td><strong className={g.total >= 0 ? 'point-plus' : 'point-minus'}>{g.total > 0 ? `+${g.total}` : g.total}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {watchlistStudents.length > 0 && (
            <div className="panel" style={{ marginBottom: '24px', borderLeft: '4px solid #dc2626' }}>
              <h3 style={{ margin: '0 0 6px', color: '#991b1b' }}>⚠️ Học sinh cần lưu ý ({watchlistStudents.length} HS – {activeTimeLabel})</h3>
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>STT</th><th>Họ và tên</th><th>Tổ</th><th>Vắng không phép (K)</th><th>Vắng có phép (P)</th><th>Điểm trừ</th></tr></thead>
                  <tbody>
                    {watchlistStudents.map((item, idx) => (
                      <tr key={item.id}>
                        <td>{idx + 1}</td>
                        <td><strong>{item.full_name}</strong></td>
                        <td>Tổ {item.group_number}</td>
                        <td><strong style={{ color: item.kCount > 0 ? '#b91c1c' : '#64748b' }}>{item.kCount}</strong></td>
                        <td>{item.pCount}</td>
                        <td><span className="point-minus">{item.minus}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {students.length > 0 && (
            <div className="panel" style={{ marginBottom: '24px', borderLeft: '4px solid #0284c7' }}>
              <div className="sub-nav" style={{ marginBottom: '10px', flexWrap: 'wrap', gap: '10px' }}>
                <h3 style={{ margin: 0 }}>✉️ Phiếu tổng hợp gửi phụ huynh ({activeTimeLabel})</h3>
                <button type="button" className="primary-btn" onClick={handleCopyParentMessage}>📋 Sao chép gửi phụ huynh</button>
              </div>
              <div className="inline-form" style={{ marginBottom: '12px' }}>
                <select value={selectedParentStudentId} onChange={(e) => setSelectedParentStudentId(e.target.value)}>
                  {students.map((st) => <option key={st.id} value={st.id}>{st.full_name} (Tổ {st.group_number})</option>)}
                </select>
                <input type="text" placeholder="Lời nhắn thêm của GVCN (không bắt buộc)" value={parentExtraNote} onChange={(e) => setParentExtraNote(e.target.value)} />
              </div>
              <textarea rows={5} readOnly value={parentMessageText} className="bulk-textarea" style={{ background: '#f8fafc', fontSize: '13.5px' }} />
            </div>
          )}

          <div className="panel" style={{ marginBottom: '24px' }}>
            <h3>🌟 Bảng điểm cá nhân học sinh ({studentScores.length} HS)</h3>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Hạng</th><th>Họ và tên</th><th>Tổ</th><th>Lượt chấm</th><th>Điểm cộng</th><th>Điểm trừ</th><th>Tổng điểm</th><th>Vắng P / K</th></tr></thead>
                <tbody>
                  {studentScores.map((st, idx) => (
                    <tr key={st.id}>
                      <td>{idx + 1}</td>
                      <td><strong>{st.full_name}</strong></td>
                      <td>Tổ {st.group_number}</td>
                      <td>{st.logCount}</td>
                      <td><span className="point-plus">+{st.plus}</span></td>
                      <td><span className="point-minus">{st.minus}</span></td>
                      <td><strong className={st.total >= 0 ? 'point-plus' : 'point-minus'}>{st.total > 0 ? `+${st.total}` : st.total}</strong></td>
                      <td>{st.pCount === 0 && st.kCount === 0 ? '—' : <><strong style={{ color: '#0369a1' }}>P:{st.pCount}</strong> · <strong style={{ color: '#b91c1c' }}>K:{st.kCount}</strong></>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="panel" ref={editLogFormRef}>
            <div className="sub-nav" style={{ marginBottom: '14px' }}>
              <h3 style={{ margin: 0 }}>📝 Nhật ký chi tiết các lượt chấm điểm ({displayedLogs.length} lượt)</h3>
              <div className="filter-bar" style={{ margin: 0 }}>
                <button type="button" className={logGroupFilter === 'ALL' ? 'filter-btn active' : 'filter-btn'} onClick={() => setLogGroupFilter('ALL')}>Tất cả các tổ</button>
                {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => (
                  <button key={num} type="button" className={logGroupFilter === String(num) ? 'filter-btn active' : 'filter-btn'} onClick={() => setLogGroupFilter(String(num))}>Tổ {num}</button>
                ))}
              </div>
            </div>

            {editingLogId && (
              <div style={{ background: '#f0f9ff', border: '1px solid #7dd3fc', borderRadius: '10px', padding: '14px', marginBottom: '16px' }}>
                <form onSubmit={handleUpdateLog} className="inline-form">
                  <select value={editLogStudentId} onChange={(e) => setEditLogStudentId(e.target.value)} required>
                    {students.map((st) => <option key={st.id} value={st.id}>{st.full_name} (Tổ {st.group_number})</option>)}
                  </select>
                  <select value={editLogCriterionId} onChange={(e) => setEditLogCriterionId(e.target.value)} required>
                    {criteria.map((cr) => <option key={cr.id} value={cr.id}>{cr.criterion_name} ({cr.points > 0 ? `+${cr.points}` : cr.points}đ)</option>)}
                  </select>
                  <input type="number" min={1} max={150} value={editLogQuantity} onChange={(e) => setEditLogQuantity(e.target.value)} required />
                  <input type="date" value={editLogDate} onChange={(e) => setEditLogDate(e.target.value)} required />
                  <input type="text" placeholder="Ghi chú" value={editLogNote} onChange={(e) => setEditLogNote(e.target.value)} />
                  <button type="submit" className="primary-btn" disabled={isUpdatingLog}>{isUpdatingLog ? 'Đang lưu...' : 'Lưu thay đổi'}</button>
                  <button type="button" onClick={handleCancelEditLog}>Hủy</button>
                </form>
              </div>
            )}

            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Ngày</th><th>Học sinh</th><th>Tổ</th><th>Tiêu chí</th><th>SL</th><th>Tổng điểm</th><th>Người chấm</th><th>Ghi chú</th><th>Thao tác</th></tr></thead>
                <tbody>
                  {displayedLogs.map((log) => {
                    const st = getStudentInfo(log.student_id)
                    return (
                      <tr key={log.id}>
                        <td>{log.score_date}</td>
                        <td><strong>{st ? st.full_name : `HS #${log.student_id}`}</strong></td>
                        <td>{st ? `Tổ ${st.group_number}` : '—'}</td>
                        <td>{getCriterionName(log.criterion_id)}</td>
                        <td>{log.quantity}</td>
                        <td><span className={log.total_points >= 0 ? 'point-plus' : 'point-minus'}>{log.total_points > 0 ? `+${log.total_points}` : log.total_points}</span></td>
                        <td>{getProfileLabel(log.graded_by)}</td>
                        <td>{log.note || '—'}</td>
                        <td>
                          <div style={{ display: 'flex', gap: '8px' }}>
                            <button type="button" onClick={() => handleStartEditLog(log)} style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #0284c7', background: '#e0f2fe', color: '#0369a1', cursor: 'pointer', fontWeight: 600 }}>Sửa</button>
                            <button type="button" onClick={() => handleDeleteLog(log)} style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #dc2626', background: '#fee2e2', color: '#b91c1c', cursor: 'pointer', fontWeight: 600 }}>Xóa</button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {viewingLeaveRequest && (() => {
        const st = getStudentInfo(viewingLeaveRequest.student_id)
        const rawReason = String(viewingLeaveRequest.reason || '').trim()

        const schoolMatch = rawReason.match(/Trường:\s*([^·\n]+?)(?=\s+(?:Lớp:|Người làm đơn:|Phụ huynh em:|Lý do:|Nơi làm đơn:|Ký tên:)|$)/i)
        const classMatch = rawReason.match(/Lớp:\s*([^·\n]+?)(?=\s+(?:Người làm đơn:|Phụ huynh em:|Lý do:|Nơi làm đơn:|Ký tên:)|$)/i)
        const parentMatch = rawReason.match(/Người làm đơn:\s*([^·\n]+?)(?=\s+(?:Phụ huynh em:|Lý do:|Nơi làm đơn:|Ký tên:)|$)/i)
        const studentMatch = rawReason.match(/Phụ huynh em:\s*([^,\n]+?)(?=,\s*hiện đang học lớp|\s+(?:Lý do:|Nơi làm đơn:|Ký tên:)|$)/i)
        const reasonMatch = rawReason.match(/Lý do:\s*([^·\n]+?)(?=\s+(?:Nơi làm đơn:|Ký tên:)|$)/i)
        const placeMatch = rawReason.match(/Nơi làm đơn:\s*([^·\n]+?)(?=\s+ngày\s+\d+|\s+Ký tên:|$)/i)
        const dateMatch = rawReason.match(/(ngày\s+\d+\s+tháng\s+\d+\s+năm\s+\d{4})/i)
        const signMatch = rawReason.match(/Ký tên:\s*(.+?)$/i)

        const rawSchool = schoolMatch ? schoolMatch[1].trim() : 'Tiểu học và Trung học cơ sở Đại Quang'
        const schoolName = rawSchool.replace(
          /^(tiểu học và)\s+(trung học)(\s+cơ sở)?\s+(đại quang)/i,
          '$1 Trung học cơ sở Đại Quang'
        )
        const classLabel = classMatch ? classMatch[1].trim() : (currentClassName || '')
        const parentName = parentMatch ? parentMatch[1].trim() : '........................................'
        const studentName = studentMatch ? studentMatch[1].trim() : (st?.full_name || `HS #${viewingLeaveRequest.student_id}`)
        const reasonText = reasonMatch ? reasonMatch[1].trim() : (rawReason || '........................................')
        const placeText = placeMatch ? placeMatch[1].trim() : 'Hà Nha'
        const dateText = dateMatch ? dateMatch[1].trim() : `ngày ${formatVNDate(viewingLeaveRequest.leave_date)}`
        const signerText = signMatch ? signMatch[1].trim() : (parentMatch ? parentMatch[1].trim() : '')

        return (
          <div
            className="login-modal"
            onClick={() => setViewingLeaveRequest(null)}
            style={{ zIndex: 999 }}
          >
            <div
              className="login-box"
              onClick={(e) => e.stopPropagation()}
              style={{
                maxWidth: '720px',
                width: '95%',
                textAlign: 'left',
                maxHeight: '90vh',
                overflowY: 'auto',
                padding: '24px 28px',
                background: '#ffffff',
                color: '#0f172a',
              }}
            >
              <button
                type="button"
                className="close-button"
                onClick={() => setViewingLeaveRequest(null)}
                aria-label="Đóng"
              >
                ×
              </button>

              <div style={{ textAlign: 'center', marginBottom: '18px' }}>
                <div style={{ fontWeight: 700, fontSize: '14px', textTransform: 'uppercase' }}>
                  CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
                </div>
                <div style={{ fontWeight: 700, fontSize: '14px', textDecoration: 'underline', marginTop: '2px' }}>
                  Độc lập – Tự do – Hạnh phúc
                </div>
                <h2 style={{ margin: '14px 0 4px', fontSize: '20px', fontWeight: 800 }}>
                  ĐƠN XIN PHÉP
                </h2>
              </div>

              <div style={{ fontSize: '15px', lineHeight: 1.75, color: '#0f172a' }}>
                <div>
                  <strong>Kính gửi:</strong> - Ban Giám hiệu trường{' '}
                  <span style={{ fontWeight: 600 }}>{schoolName}</span>
                </div>
                <div style={{ paddingLeft: '72px' }}>
                  - Giáo viên chủ nhiệm đồng kính gửi giáo viên bộ môn lớp{' '}
                  <span style={{ fontWeight: 600 }}>{classLabel}</span>
                </div>

                <div style={{ marginTop: '8px' }}>
                  <strong>Tôi tên là:</strong>{' '}
                  <span style={{ fontWeight: 600 }}>{parentName}</span>
                </div>

                <div>
                  <strong>Phụ huynh em:</strong>{' '}
                  <span style={{ fontWeight: 600 }}>{studentName}</span>
                  {st?.group_number ? ` (Tổ ${st.group_number})` : ''}, hiện đang học lớp{' '}
                  <span style={{ fontWeight: 600 }}>{classLabel}</span>.
                </div>

                <div>
                  Hôm nay tôi làm đơn này xin phép cho con tôi được phép nghỉ học{' '}
                  <strong>{viewingLeaveRequest.session_label}</strong> ngày{' '}
                  <strong>{formatVNDate(viewingLeaveRequest.leave_date)}</strong>.
                </div>

                <div>
                  <strong>Lý do:</strong>{' '}
                  <span style={{ fontWeight: 600 }}>{reasonText}</span>
                </div>

                <p style={{ margin: '10px 0 6px' }}>
                  Trong khoảng thời gian xin nghỉ học, gia đình chúng tôi sẽ nhắc nhở, đôn đốc con em ghi chép bài và học bài đầy đủ để không bị mất lượng kiến thức do nghỉ học.
                </p>

                <p style={{ margin: '6px 0 14px' }}>
                  Tôi chân thành cảm ơn!
                </p>

                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '12px' }}>
                  <div style={{ textAlign: 'center', minWidth: '240px' }}>
                    <div style={{ fontStyle: 'italic' }}>
                      {placeText}, {dateText}
                    </div>
                    <div style={{ fontWeight: 700, marginTop: '6px' }}>Phụ huynh</div>
                    <div style={{ marginTop: '28px', fontWeight: 700 }}>{signerText}</div>
                  </div>
                </div>
              </div>

              <div style={{ marginTop: '20px', display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  disabled={deletingLeaveId === viewingLeaveRequest.id}
                  onClick={() => handleDeleteLeaveRequest(viewingLeaveRequest)}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '8px',
                    border: '1px solid #dc2626',
                    background: '#fee2e2',
                    color: '#b91c1c',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  {deletingLeaveId === viewingLeaveRequest.id ? 'Đang xóa...' : '🗑️ Xóa đơn này'}
                </button>
                <button
                  type="button"
                  className="back-button secondary"
                  onClick={() => setViewingLeaveRequest(null)}
                >
                  Đóng lại
                </button>
              </div>
            </div>
          </div>
        )
      })()}

      <ClassPresentationModal
        isOpen={showPresentationModal}
        onClose={() => setShowPresentationModal(false)}
        className={currentClassName}
        schoolYear={currentSchoolYear}
        groupCount={groupCount}
        students={students}
        scoreLogs={scoreLogs}
        attendanceLogs={attendanceLogs}
      />
    </section>
  )
}
