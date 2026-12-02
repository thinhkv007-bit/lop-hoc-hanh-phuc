import { useEffect, useRef, useState } from 'react'
import * as XLSX from 'xlsx'
import { createClient } from '@supabase/supabase-js'
import { supabase } from './supabaseClient'

const SCHOOL_YEAR_OPTIONS = [
  '2025-2026',
  '2026-2027',
  '2027-2028',
  '2028-2029',
  '2029-2030',
  '2030-2031',
  '2031-2032',
  '2032-2033',
  '2033-2034',
  '2034-2035',
]

// Tạo mã lớp ngắn gọn, duy nhất (VD: "6/1" -> "61A8K2")
function generateClassCode(className) {
  const prefix = String(className || 'LOP')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let rand = ''
  for (let i = 0; i < 4; i++) {
    rand += chars[Math.floor(Math.random() * chars.length)]
  }
  return `${prefix}${rand}`
}

// Chuyển Họ tên + Mã lớp thành email nội bộ ngầm (tránh trùng tên học sinh giữa các trường)
function leaderToInternalEmail(input, classCode) {
  const trimmed = input.trim()
  if (trimmed.includes('@')) return trimmed.toLowerCase()
  const slug = trimmed
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
  const codeSlug = String(classCode || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
  return codeSlug ? `${slug}.${codeSlug}@lophoc.vn` : `${slug}@lophoc.vn`
}

// Tách tên lớp dạng "7/5" thành Khối ("7") và Số lớp ("5")
function parseClassNameParts(name) {
  const raw = String(name || '').trim()
  if (raw.includes('/')) {
    const [grade, num] = raw.split('/')
    return { grade: grade.trim() || '6', num: num.trim() || '1' }
  }
  return { grade: '6', num: '1' }
}

// Lấy chuỗi ngày YYYY-MM-DD theo giờ địa phương (Việt Nam)
function toLocalYMD(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

// Hiển thị ngày dạng DD/MM/YYYY
function formatVNDate(ymd) {
  if (!ymd) return ''
  const [y, m, d] = ymd.split('-')
  if (!y || !m || !d) return ymd
  return `${d}/${m}/${y}`
}

// Tính khoảng ngày Thứ 2 -> Chủ nhật của tuần hiện tại
function getCurrentWeekRange() {
  const now = new Date()
  const day = now.getDay() // 0 = CN, 1 = T2 ... 6 = T7
  const diffToMonday = day === 0 ? 6 : day - 1
  const monday = new Date(now)
  monday.setDate(now.getDate() - diffToMonday)
  const sunday = new Date(monday)
  sunday.setDate(monday.getDate() + 6)
  return { start: toLocalYMD(monday), end: toLocalYMD(sunday) }
}

// Tính khoảng ngày đầu tháng -> cuối tháng hiện tại
function getCurrentMonthRange() {
  const now = new Date()
  const firstDay = new Date(now.getFullYear(), now.getMonth(), 1)
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0)
  return { start: toLocalYMD(firstDay), end: toLocalYMD(lastDay) }
}

export default function TeacherDashboard({
  currentUser,
  initialTab = 'home',
  onActiveClassChange,
}) {
  const [activeTab, setActiveTab] = useState(initialTab) // 'home' | 'classes' | 'students' | 'criteria' | 'attendance' | 'ranking' | 'leaders'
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
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')

  // Khóa sổ dữ liệu đến ngày (ngăn Ban cán sự sửa/xóa các ngày đã chốt)
  const [lockDateInput, setLockDateInput] = useState('')
  const [isSavingLockDate, setIsSavingLockDate] = useState(false)
  const [isCloningCriteria, setIsCloningCriteria] = useState(false)

  // Bộ lọc xem & thống kê điểm danh vắng (P/K) theo ngày hoặc khoảng thời gian
  const [attViewMode, setAttViewMode] = useState('DAY') // 'DAY' | 'SUMMARY'
  const [attSummaryRange, setAttSummaryRange] = useState('THIS_WEEK') // 'THIS_WEEK' | 'THIS_MONTH' | 'CUSTOM' | 'ALL'
  const [attStartDate, setAttStartDate] = useState(() => getCurrentWeekRange().start)
  const [attEndDate, setAttEndDate] = useState(() => getCurrentWeekRange().end)
  const [attFilterDate, setAttFilterDate] = useState(() => toLocalYMD())
  const [attFilterGroup, setAttFilterGroup] = useState('ALL')
  const [attFilterSession, setAttFilterSession] = useState('ALL')
  const [isRefreshingAttendance, setIsRefreshingAttendance] = useState(false)

  // Đổi mật khẩu tài khoản Giáo viên
  const [showTeacherPasswordBox, setShowTeacherPasswordBox] = useState(false)
  const [newTeacherPassword, setNewTeacherPassword] = useState('')
  const [confirmTeacherPassword, setConfirmTeacherPassword] = useState('')
  const [isUpdatingTeacherPassword, setIsUpdatingTeacherPassword] = useState(false)

  // Mật khẩu chung Cổng Thành viên (Giáo viên cấp cho học sinh xem điểm)
  const [memberPasswordInput, setMemberPasswordInput] = useState('123456')
  const [isSavingMemberPassword, setIsSavingMemberPassword] = useState(false)

  // Quản lý Năm học & Tạo lớp mới (định dạng Khối/Lớp: 6/1, 6/2, 7/5...)
  const [newClassYear, setNewClassYear] = useState('2026-2027')
  const [customNewYear, setCustomNewYear] = useState('')
  const [newClassGrade, setNewClassGrade] = useState('6')
  const [newClassNumber, setNewClassNumber] = useState('1')
  const [newClassGroups, setNewClassGroups] = useState(4)
  const [activateNewClass, setActivateNewClass] = useState(true)
  const [isCreatingClass, setIsCreatingClass] = useState(false)
  const [isSwitchingClass, setIsSwitchingClass] = useState(false)

  // Trạng thái sửa Năm học / Tên lớp / Mã lớp
  const [editingClassId, setEditingClassId] = useState(null)
  const [editClassYear, setEditClassYear] = useState('2026-2027')
  const [editClassGrade, setEditClassGrade] = useState('7')
  const [editClassNumber, setEditClassNumber] = useState('5')
  const [editClassGroups, setEditClassGroups] = useState(4)
  const [editClassCode, setEditClassCode] = useState('')
  const [isUpdatingClass, setIsUpdatingClass] = useState(false)

  // Bộ lọc, chọn nhiều và form thêm 1 học sinh
  const [filterGroup, setFilterGroup] = useState('ALL')
  const [selectedStudentIds, setSelectedStudentIds] = useState([])
  const [isBulkDeleting, setIsBulkDeleting] = useState(false)
  const [fullName, setFullName] = useState('')
  const [studentCode, setStudentCode] = useState('')
  const [gender, setGender] = useState('Nam')
  const [groupNumber, setGroupNumber] = useState(1)
  const [groupRole, setGroupRole] = useState('Thành viên')
  const [isSaving, setIsSaving] = useState(false)

  // Nhập hàng loạt (Excel / Copy-Dán)
  const [showBulkImport, setShowBulkImport] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const [defaultBulkGroup, setDefaultBulkGroup] = useState(1)
  const [bulkPreview, setBulkPreview] = useState([])
  const [isBulkSaving, setIsBulkSaving] = useState(false)

  // Form thêm tiêu chí rèn luyện
  const [newCriterionName, setNewCriterionName] = useState('')
  const [newCriterionType, setNewCriterionType] = useState('PLUS') // 'PLUS' | 'MINUS'
  const [newCriterionPoints, setNewCriterionPoints] = useState(2)
  const [newCriterionUnit, setNewCriterionUnit] = useState('lần')
  const [isAddingCriterion, setIsAddingCriterion] = useState(false)

  // Form phân công Ban cán sự có sẵn & xoay vòng chấm chéo
  const [selectedLeaderId, setSelectedLeaderId] = useState('')
  const [assignGroupNumber, setAssignGroupNumber] = useState(1)
  const [isAssignSaving, setIsAssignSaving] = useState(false)
  const [isRotatingAssignments, setIsRotatingAssignments] = useState(false)

  // Form tạo mới tài khoản Tổ trưởng bằng Họ tên + Mật khẩu
  const [newLeaderName, setNewLeaderName] = useState('')
  const [newLeaderPassword, setNewLeaderPassword] = useState('123456')
  const [newLeaderGroup, setNewLeaderGroup] = useState(2)
  const [isCreatingLeader, setIsCreatingLeader] = useState(false)

  // Bộ lọc thời gian (từ ngày -> đến ngày) & tổ cho Bảng xếp hạng / Nhật ký chấm điểm
  const [timeFilter, setTimeFilter] = useState('ALL') // 'ALL' | 'TODAY' | 'THIS_WEEK' | 'THIS_MONTH' | 'CUSTOM'
  const [customStartDate, setCustomStartDate] = useState(() => getCurrentWeekRange().start)
  const [customEndDate, setCustomEndDate] = useState(() => getCurrentWeekRange().end)
  const [logGroupFilter, setLogGroupFilter] = useState('ALL')

  // Phiếu nhận xét gửi phụ huynh
  const [selectedParentStudentId, setSelectedParentStudentId] = useState('')
  const [parentExtraNote, setParentExtraNote] = useState('')

  // Trạng thái Giáo viên sửa lượt chấm điểm
  const editLogFormRef = useRef(null)
  const [editingLogId, setEditingLogId] = useState(null)
  const [editLogStudentId, setEditLogStudentId] = useState('')
  const [editLogCriterionId, setEditLogCriterionId] = useState('')
  const [editLogQuantity, setEditLogQuantity] = useState(1)
  const [editLogDate, setEditLogDate] = useState('')
  const [editLogNote, setEditLogNote] = useState('')
  const [isUpdatingLog, setIsUpdatingLog] = useState(false)

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab)
  }, [initialTab])

  useEffect(() => {
    loadInitialData()
  }, [])

  useEffect(() => {
    if (students.length > 0 && !selectedParentStudentId) {
      setSelectedParentStudentId(String(students[0].id))
    }
  }, [students])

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
        .from('classes')
        .select('*')
        .eq('teacher_id', uid)
        .order('school_year', { ascending: false })
        .order('name', { ascending: true })

      if (classErr) throw classErr
      const classesArr = classList || []
      setAllClasses(classesArr)

      const classData = classesArr.find((c) => c.is_active) || classesArr[0] || null
      setActiveClass(classData)
      setMemberPasswordInput(classData?.member_password || '123456')
      setLockDateInput(classData?.locked_until_date || '')
      if (onActiveClassChange) {
        onActiveClassChange(classData)
      }

      if (classesArr.length === 0) {
        setActiveTab('classes')
      }

      let { data: criteriaData, error: criteriaErr } = await supabase
        .from('scoring_criteria')
        .select('*')
        .eq('teacher_id', uid)
        .order('id', { ascending: true })

      if (criteriaErr) throw criteriaErr
      if ((!criteriaData || criteriaData.length === 0) && uid) {
        await supabase.rpc('seed_default_criteria_for_teacher', { p_teacher_id: uid })
        const reloadCr = await supabase
          .from('scoring_criteria')
          .select('*')
          .eq('teacher_id', uid)
          .order('id', { ascending: true })
        criteriaData = reloadCr.data || []
      }
      setCriteria(criteriaData || [])

      const { data: profileData } = await supabase.from('profiles').select('*')
      const allProf = profileData || []
      setAllProfiles(allProf)

      const leaderProfiles = allProf.filter((p) => p.role !== 'ADMIN')
      setProfiles(leaderProfiles)
      if (leaderProfiles.length > 0 && !selectedLeaderId) {
        setSelectedLeaderId(leaderProfiles[0].id)
      }

      if (classData) {
        const { data: studentData, error: studentErr } = await supabase
          .from('students')
          .select('*')
          .eq('class_id', classData.id)
          .order('group_number', { ascending: true })
          .order('full_name', { ascending: true })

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
        }

        if (stList.length > 0) {
          const studentIds = stList.map((s) => s.id)
          const { data: logData, error: logErr } = await supabase
            .from('student_score_logs')
            .select('*')
            .in('student_id', studentIds)
            .order('score_date', { ascending: false })
            .order('created_at', { ascending: false })

          if (logErr) throw logErr
          setScoreLogs(logData || [])

          const { data: attData } = await supabase
            .from('student_attendance_logs')
            .select('*')
            .in('student_id', studentIds)
            .order('attendance_date', { ascending: false })
            .order('session_label', { ascending: true })

          setAttendanceLogs(attData || [])
        } else {
          setScoreLogs([])
          setAttendanceLogs([])
        }

        const { data: assignData } = await supabase
          .from('grading_assignments')
          .select('*')
          .eq('class_id', classData.id)
          .is('revoked_at', null)
          .order('assigned_group', { ascending: true })

        setAssignments(assignData || [])
      } else {
        setStudents([])
        setScoreLogs([])
        setAttendanceLogs([])
        setAssignments([])
      }
    } catch (err) {
      setMessage('Không tải được dữ liệu: ' + (err.message || 'Lỗi không xác định'))
    } finally {
      setLoading(false)
    }
  }

  // Lưu hoặc gỡ ngày khóa sổ của lớp hiện tại
  async function handleSaveLockDate(nextLockValue = lockDateInput) {
    if (!activeClass) return
    setIsSavingLockDate(true)
    setMessage('')

    const cleanDate = nextLockValue ? nextLockValue.trim() : null
    try {
      const { data, error } = await supabase
        .from('classes')
        .update({ locked_until_date: cleanDate })
        .eq('id', activeClass.id)
        .select()
        .single()

      if (error) throw error

      setActiveClass(data)
      setLockDateInput(data.locked_until_date || '')
      setAllClasses((prev) => prev.map((c) => (c.id === data.id ? data : c)))
      setMessage(
        cleanDate
          ? `Đã khóa sổ dữ liệu Lớp ${data.name} đến ngày ${formatVNDate(cleanDate)}. Ban cán sự sẽ không sửa/xóa được các ngày này.`
          : `Đã mở khóa sổ dữ liệu cho Lớp ${data.name}.`
      )
    } catch (err) {
      setMessage('Không thể cập nhật ngày khóa sổ: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSavingLockDate(false)
    }
  }

  // Nhân bản nhanh toàn bộ tiêu chí đang có để dùng lại cho lớp/năm học mới
  async function handleDuplicateAllCriteria() {
    if (!teacherId || criteria.length === 0) return
    const ok = window.confirm(
      `Tạo thêm 1 bản sao cho ${criteria.length} tiêu chí hiện tại để tiện chỉnh sửa cho năm học / lớp mới?`
    )
    if (!ok) return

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
        if ('category' in c && c.category != null) {
          copyRow.category = c.category
        }
        return copyRow
      })

      const { data, error } = await supabase
        .from('scoring_criteria')
        .insert(rows)
        .select()

      if (error) throw error
      setCriteria((prev) => [...prev, ...(data || [])])
      setMessage(`Đã sao chép thêm ${data?.length || 0} tiêu chí thành công!`)
    } catch (err) {
      setMessage('Không thể sao chép tiêu chí: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsCloningCriteria(false)
    }
  }

  // Tải lại danh sách điểm danh mới nhất từ Supabase
  async function handleRefreshAttendance() {
    if (!activeClass || students.length === 0) return
    setIsRefreshingAttendance(true)
    setMessage('')
    try {
      const studentIds = students.map((s) => s.id)
      const { data: attData, error } = await supabase
        .from('student_attendance_logs')
        .select('*')
        .in('student_id', studentIds)
        .order('attendance_date', { ascending: false })
        .order('session_label', { ascending: true })

      if (error) throw error
      setAttendanceLogs(attData || [])
      setMessage(`Đã cập nhật dữ liệu điểm danh mới nhất (${(attData || []).length} lượt vắng toàn kỳ).`)
    } catch (err) {
      setMessage('Không tải lại được dữ liệu điểm danh: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsRefreshingAttendance(false)
    }
  }

  // Giáo viên xóa 1 bản ghi điểm danh vắng (nếu tổ trưởng chọn nhầm)
  async function handleDeleteAttendanceLog(att) {
    const st = getStudentInfo(att.student_id)
    const stName = st ? st.full_name : `HS #${att.student_id}`
    const ok = window.confirm(
      `Xóa ghi nhận vắng (${att.status}) của "${stName}" vào ${att.session_label} ngày ${formatVNDate(att.attendance_date)}?`
    )
    if (!ok) return

    setMessage('')
    try {
      const { error } = await supabase
        .from('student_attendance_logs')
        .delete()
        .eq('id', att.id)

      if (error) throw error
      setAttendanceLogs((prev) => prev.filter((item) => item.id !== att.id))
      setMessage(`Đã xóa ghi nhận vắng của "${stName}".`)
    } catch (err) {
      setMessage('Không xóa được ghi nhận điểm danh: ' + (err.message || 'Vui lòng thử lại.'))
    }
  }

  function handleSelectAttSummaryPreset(preset) {
    setAttSummaryRange(preset)
    if (preset === 'THIS_WEEK') {
      const wk = getCurrentWeekRange()
      setAttStartDate(wk.start)
      setAttEndDate(wk.end)
    } else if (preset === 'THIS_MONTH') {
      const mo = getCurrentMonthRange()
      setAttStartDate(mo.start)
      setAttEndDate(mo.end)
    }
  }

  // Xuất báo cáo điểm danh (theo ngày đang xem hoặc theo kỳ tổng hợp) ra Excel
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
          idx + 1,
          item.full_name,
          `Tổ ${item.group_number}`,
          item.pCount,
          item.kCount,
          item.totalAbsent,
          item.detailText,
        ]),
      ]
      const ws = XLSX.utils.aoa_to_sheet(rows)
      ws['!cols'] = [
        { wch: 6 },
        { wch: 26 },
        { wch: 10 },
        { wch: 16 },
        { wch: 18 },
        { wch: 15 },
        { wch: 42 },
      ]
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
          idx + 1,
          st ? st.full_name : `HS #${att.student_id}`,
          grp ? `Tổ ${grp}` : '',
          att.session_label || 'Buổi sáng',
          att.status === 'P' ? 'Vắng có phép' : 'Vắng không phép',
          att.status,
          getProfileLabel(att.recorded_by),
        ]
      }),
    ]

    const ws = XLSX.utils.aoa_to_sheet(rows)
    ws['!cols'] = [
      { wch: 6 },
      { wch: 26 },
      { wch: 10 },
      { wch: 15 },
      { wch: 18 },
      { wch: 10 },
      { wch: 22 },
    ]
    XLSX.utils.book_append_sheet(wb, ws, 'DiemDanhVang')

    const fileName = `Diem_Danh_Vang_Lop_${safeClassName}_${attFilterDate || toLocalYMD()}.xlsx`
    XLSX.writeFile(wb, fileName)
    setMessage(`Đã xuất file điểm danh "${fileName}" thành công!`)
  }

  // Đổi mật khẩu tài khoản đăng nhập của Giáo viên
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
      const { error } = await supabase.auth.updateUser({
        password: newTeacherPassword,
      })
      if (error) throw error

      setNewTeacherPassword('')
      setConfirmTeacherPassword('')
      setShowTeacherPasswordBox(false)
      setMessage('Đã đổi mật khẩu tài khoản Giáo viên thành công! Lần đăng nhập sau hãy dùng mật khẩu mới.')
    } catch (err) {
      setMessage('Không thể đổi mật khẩu: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsUpdatingTeacherPassword(false)
    }
  }

  // Sao chép đường link trực tiếp của lớp đang chọn để gửi cho Ban cán sự & Thành viên
  async function handleCopyClassLink(cls = activeClass) {
    if (!cls?.class_code) return
    const shareUrl = `${window.location.origin}/?lop=${cls.class_code}`
    try {
      await navigator.clipboard.writeText(shareUrl)
      setMessage(
        `Đã sao chép link Lớp ${cls.name} (${shareUrl}) và Mã lớp "${cls.class_code}". Hãy dán gửi cho học sinh!`
      )
    } catch {
      setMessage(`Link lớp: ${shareUrl} | Mã lớp: ${cls.class_code}`)
    }
  }

  // Cập nhật mật khẩu chung cho Cổng Thành viên của lớp hiện tại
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
        .from('classes')
        .update({ member_password: cleanPwd })
        .eq('id', activeClass.id)
        .select()
        .single()

      if (error) throw error

      setActiveClass(data)
      setAllClasses((prev) => prev.map((c) => (c.id === data.id ? data : c)))
      setMemberPasswordInput(data.member_password || cleanPwd)
      setMessage(
        `Đã lưu mật khẩu chung Cổng Thành viên Lớp ${data.name} thành: "${cleanPwd}" (Mã lớp: ${data.class_code}).`
      )
    } catch (err) {
      setMessage('Không thể lưu mật khẩu chung: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSavingMemberPassword(false)
    }
  }

  // Tạo lớp mới cho một năm học (VD: 6/1, 6/2, 7/5...)
  async function handleCreateClass(e) {
    e.preventDefault()
    if (!teacherId) return

    const yearValue =
      newClassYear === 'CUSTOM' ? customNewYear.trim() : newClassYear.trim()
    const numClean = String(newClassNumber).replace(/[^\d]/g, '')

    if (!yearValue) {
      setMessage('Vui lòng chọn hoặc nhập năm học (VD: 2027-2028).')
      return
    }
    if (!numClean || Number(numClean) <= 0) {
      setMessage('Vui lòng nhập số lớp hợp lệ (VD: 1, 2, 3... để tạo lớp 6/1, 6/2...).')
      return
    }

    const formattedName = `${newClassGrade}/${Number(numClean)}`
    const duplicated = allClasses.some(
      (c) =>
        (c.school_year || '').trim() === yearValue &&
        (c.name || '').trim().toLowerCase() === formattedName.toLowerCase()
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
        teacher_id: teacherId,
        name: formattedName,
        school_year: yearValue,
        groups_count: Number(newClassGroups) || 4,
        member_password: '123456',
        class_code: newCode,
        is_active: false,
      }
      if (allClasses.length > 0 && 'created_at' in allClasses[0]) {
        payload.created_at = new Date().toISOString()
      }

      const { data: inserted, error: insertErr } = await supabase
        .from('classes')
        .insert([payload])
        .select()
        .single()

      if (insertErr) throw insertErr

      if (activateNewClass || allClasses.length === 0) {
        const { error: offErr } = await supabase
          .from('classes')
          .update({ is_active: false })
          .eq('teacher_id', teacherId)
          .neq('id', inserted.id)
        if (offErr) throw offErr

        const { error: onErr } = await supabase
          .from('classes')
          .update({ is_active: true })
          .eq('id', inserted.id)
        if (onErr) throw onErr

        setMessage(
          `Đã tạo Lớp ${formattedName} (Năm học ${yearValue} · Mã lớp: ${inserted.class_code}) và chuyển sang làm lớp hiện tại!`
        )
        await loadInitialData(true)
      } else {
        setAllClasses((prev) =>
          [...prev, inserted].sort(
            (a, b) =>
              (b.school_year || '').localeCompare(a.school_year || '') ||
              (a.name || '').localeCompare(b.name || '')
          )
        )
        setMessage(
          `Đã tạo Lớp ${formattedName} (Năm học ${yearValue} · Mã lớp: ${inserted.class_code}) thành công!`
        )
      }

      setCustomNewYear('')
    } catch (err) {
      setMessage('Không thể tạo lớp mới: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsCreatingClass(false)
    }
  }

  // Chuyển đổi sang năm học & lớp khác của chính Giáo viên
  async function handleActivateClass(cls) {
    if (!teacherId || (activeClass && cls.id === activeClass.id)) return

    setIsSwitchingClass(true)
    setMessage('')

    try {
      const { error: offErr } = await supabase
        .from('classes')
        .update({ is_active: false })
        .eq('teacher_id', teacherId)
        .neq('id', cls.id)
      if (offErr) throw offErr

      const { error: onErr } = await supabase
        .from('classes')
        .update({ is_active: true })
        .eq('id', cls.id)
      if (onErr) throw onErr

      setMessage(
        `Đã chuyển sang Lớp ${cls.name} (Năm học ${cls.school_year || '2026-2027'} · Mã lớp: ${cls.class_code || ''}).`
      )
      await loadInitialData(true)
    } catch (err) {
      setMessage('Không thể chuyển lớp: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSwitchingClass(false)
    }
  }

  // Bắt đầu sửa tên lớp / năm học / số tổ / mã lớp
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
    const codeClean = editClassCode
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '')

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
      (c) =>
        c.id !== editingClassId &&
        (c.school_year || '').trim() === yearClean &&
        (c.name || '').trim().toLowerCase() === updatedName.toLowerCase()
    )
    if (duplicated) {
      setMessage(`Lớp ${updatedName} trong năm học ${yearClean} đã tồn tại.`)
      return
    }

    setIsUpdatingClass(true)
    setMessage('')

    try {
      const { data, error } = await supabase
        .from('classes')
        .update({
          name: updatedName,
          school_year: yearClean,
          groups_count: Number(editClassGroups) || 4,
          class_code: codeClean,
        })
        .eq('id', editingClassId)
        .select()
        .single()

      if (error) {
        if (error.code === '23505') {
          throw new Error(`Mã lớp "${codeClean}" đã có lớp khác sử dụng, vui lòng chọn mã khác.`)
        }
        throw error
      }

      setAllClasses((prev) =>
        prev
          .map((c) => (c.id === editingClassId ? data : c))
          .sort(
            (a, b) =>
              (b.school_year || '').localeCompare(a.school_year || '') ||
              (a.name || '').localeCompare(b.name || '')
          )
      )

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
    const ok = window.confirm(
      `Bạn có chắc muốn xóa Lớp ${cls.name} (Năm học ${cls.school_year || ''}) không?`
    )
    if (!ok) return

    setMessage('')
    const { error } = await supabase.from('classes').delete().eq('id', cls.id)
    if (error) {
      if (error.code === '23503' || (error.message && error.message.includes('foreign key'))) {
        setMessage(
          `Không thể xóa Lớp ${cls.name} vì lớp này đang có danh sách học sinh hoặc dữ liệu chấm điểm đã lưu.`
        )
      } else {
        setMessage('Không thể xóa lớp: ' + error.message)
      }
      return
    }

    const remaining = allClasses.filter((c) => c.id !== cls.id)
    setAllClasses(remaining)
    if (activeClass?.id === cls.id) {
      setActiveClass(null)
      if (onActiveClassChange) onActiveClassChange(null)
    }
    setMessage(`Đã xóa Lớp ${cls.name} (Năm học ${cls.school_year || ''}).`)
  }

  async function handleAddStudent(e) {
    e.preventDefault()
    if (!activeClass || !fullName.trim()) return

    setIsSaving(true)
    setMessage('')

    try {
      const { data, error } = await supabase
        .from('students')
        .insert([
          {
            class_id: activeClass.id,
            student_code: studentCode.trim() || `HS${Date.now().toString().slice(-4)}`,
            full_name: fullName.trim(),
            gender,
            group_number: Number(groupNumber),
            group_role: groupRole || 'Thành viên',
            is_active: true,
            created_at: new Date().toISOString(),
          },
        ])
        .select()
        .single()

      if (error) throw error

      setStudents((prev) =>
        [...prev, data].sort(
          (a, b) => a.group_number - b.group_number || a.full_name.localeCompare(b.full_name)
        )
      )
      setFullName('')
      setStudentCode('')
      setGroupRole('Thành viên')
      setMessage(`Đã thêm học sinh "${data.full_name}" vào Tổ ${data.group_number}.`)
    } catch (err) {
      setMessage('Lỗi khi thêm học sinh: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsSaving(false)
    }
  }

  // Cập nhật nhanh Giới tính / Tổ / Vai trò ngay trên từng dòng học sinh
  async function handleUpdateStudentField(student, field, value) {
    if (student[field] === value) return
    setMessage('')

    const { data, error } = await supabase
      .from('students')
      .update({ [field]: value })
      .eq('id', student.id)
      .select()
      .single()

    if (error) {
      setMessage('Không thể cập nhật thông tin học sinh: ' + error.message)
      return
    }

    setStudents((prev) =>
      prev
        .map((s) => (s.id === student.id ? data : s))
        .sort(
          (a, b) => a.group_number - b.group_number || a.full_name.localeCompare(b.full_name)
        )
    )

    const labelMap = {
      gender: `giới tính thành "${value}"`,
      group_number: `sang Tổ ${value}`,
      group_role: `vai trò thành "${value}"`,
    }
    setMessage(`Đã cập nhật ${labelMap[field] || 'thông tin'} cho "${student.full_name}".`)
  }

  function normalizeStudentRow(cols, fallbackGroup, maxGroups) {
    const rawName = String(cols[0] ?? '').trim()
    if (!rawName) return null

    const lowerName = rawName.toLowerCase()
    if (lowerName === 'họ và tên' || lowerName === 'họ tên' || lowerName === 'full_name') {
      return null
    }

    const rawGender = String(cols[1] ?? '').trim().toLowerCase()
    const parsedGender = rawGender.includes('nữ') || rawGender === 'nu' ? 'Nữ' : 'Nam'

    const rawGroup = String(cols[2] ?? '').replace(/[^\d]/g, '')
    let parsedGroup = rawGroup ? Number(rawGroup) : Number(fallbackGroup)
    if (!parsedGroup || parsedGroup < 1 || parsedGroup > maxGroups) {
      parsedGroup = Number(fallbackGroup)
    }

    const parsedRole = String(cols[3] ?? '').trim() || 'Thành viên'
    const parsedCode = String(cols[4] ?? '').trim()

    return {
      full_name: rawName,
      gender: parsedGender,
      group_number: parsedGroup,
      group_role: parsedRole,
      student_code: parsedCode,
    }
  }

  function handleParsePaste(text, fallbackGroup = defaultBulkGroup) {
    setPasteText(text)
    const maxGroups = activeClass?.groups_count || 4
    const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '')
    const parsed = []

    for (const line of lines) {
      const cols = line.includes('\t')
        ? line.split('\t')
        : line.includes(';')
        ? line.split(';')
        : line.split(',')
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
        setMessage(`Đã đọc được ${parsed.length} học sinh từ file "${file.name}". Kiểm tra lại rồi bấm Lưu.`)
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
      class_id: activeClass.id,
      student_code: st.student_code || `HS${baseCode}${String(idx + 1).padStart(2, '0')}`,
      full_name: st.full_name,
      gender: st.gender,
      group_number: st.group_number,
      group_role: st.group_role,
      is_active: true,
      created_at: now,
    }))

    try {
      const { data, error } = await supabase.from('students').insert(payload).select()
      if (error) throw error

      setStudents((prev) =>
        [...prev, ...(data || [])].sort(
          (a, b) => a.group_number - b.group_number || a.full_name.localeCompare(b.full_name)
        )
      )
      setBulkPreview([])
      setPasteText('')
      setShowBulkImport(false)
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
    setSelectedStudentIds((prev) =>
      prev.includes(studentId) ? prev.filter((id) => id !== studentId) : [...prev, studentId]
    )
  }

  function handleToggleSelectAllFiltered() {
    const visibleIds = filteredStudents.map((s) => s.id)
    if (visibleIds.length === 0) return
    const allSelected = visibleIds.every((id) => selectedStudentIds.includes(id))

    if (allSelected) {
      setSelectedStudentIds((prev) => prev.filter((id) => !visibleIds.includes(id)))
    } else {
      setSelectedStudentIds((prev) => Array.from(new Set([...prev, ...visibleIds])))
    }
  }

  async function handleBulkDeleteStudents() {
    if (selectedStudentIds.length === 0) return

    const count = selectedStudentIds.length
    const ok = window.confirm(
      `Bạn có chắc muốn xóa ${count} học sinh đã chọn không? Thao tác này không thể hoàn tác.`
    )
    if (!ok) return

    setIsBulkDeleting(true)
    setMessage('')

    try {
      const { error } = await supabase
        .from('students')
        .delete()
        .in('id', selectedStudentIds)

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

  // Thêm tiêu chí rèn luyện mới cho riêng Giáo viên này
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
      const templateRow =
        criteria.find((c) => (signedPoints >= 0 ? c.points >= 0 : c.points < 0)) || criteria[0]

      const payload = {
        teacher_id: teacherId,
        criterion_name: newCriterionName.trim(),
        criterion_type:
          templateRow?.criterion_type || (signedPoints >= 0 ? 'PLUS' : 'MINUS'),
        points: signedPoints,
        unit: newCriterionUnit.trim() || 'lần',
        is_active: true,
      }

      if (templateRow) {
        if ('category' in templateRow && templateRow.category != null) {
          payload.category = templateRow.category
        }
        if ('created_at' in templateRow) {
          payload.created_at = new Date().toISOString()
        }
      }

      const { data, error } = await supabase
        .from('scoring_criteria')
        .insert([payload])
        .select()
        .single()

      if (error) throw error

      setCriteria((prev) => [...prev, data])
      setNewCriterionName('')
      setNewCriterionPoints(2)
      setNewCriterionUnit('lần')
      setMessage(
        `Đã thêm tiêu chí "${data.criterion_name}" (${data.points > 0 ? '+' + data.points : data.points} điểm).`
      )
    } catch (err) {
      setMessage('Không thể thêm tiêu chí: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsAddingCriterion(false)
    }
  }

  async function handleToggleCriteria(item) {
    const { error } = await supabase
      .from('scoring_criteria')
      .update({ is_active: !item.is_active })
      .eq('id', item.id)

    if (error) {
      setMessage('Không thể cập nhật tiêu chí: ' + error.message)
      return
    }

    setCriteria((prev) =>
      prev.map((c) => (c.id === item.id ? { ...c, is_active: !c.is_active } : c))
    )
  }

  // Xóa tiêu chí rèn luyện
  async function handleDeleteCriteria(item) {
    if (!window.confirm(`Bạn có chắc muốn xóa tiêu chí "${item.criterion_name}" không?`)) return

    setMessage('')
    const { error } = await supabase
      .from('scoring_criteria')
      .delete()
      .eq('id', item.id)

    if (error) {
      if (error.code === '23503' || (error.message && error.message.includes('foreign key'))) {
        setMessage(
          `Không thể xóa "${item.criterion_name}" vì tiêu chí này đã có dữ liệu chấm điểm. Bạn hãy bấm nút "Đang dùng" để chuyển sang "Đã tắt" nhé!`
        )
      } else {
        setMessage('Không thể xóa tiêu chí: ' + error.message)
      }
      return
    }

    setCriteria((prev) => prev.filter((c) => c.id !== item.id))
    setMessage(`Đã xóa tiêu chí "${item.criterion_name}".`)
  }

  // Tạo tài khoản Tổ trưởng bằng Họ và tên + Mật khẩu (gắn kèm Mã lớp để không trùng giữa các trường)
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
        email: internalEmail,
        password: newLeaderPassword.trim(),
        options: {
          data: {
            full_name: newLeaderName.trim(),
            role: 'GROUP_LEADER',
            created_by: teacherId,
          },
        },
      })

      if (signUpErr) throw signUpErr
      const newUserId = signUpData?.user?.id
      if (!newUserId) {
        throw new Error('Không tạo được tài khoản (có thể tên này đã được tạo trong lớp).')
      }

      const { data: profileRow, error: profileErr } = await supabase
        .from('profiles')
        .upsert(
          {
            id: newUserId,
            full_name: newLeaderName.trim(),
            email: internalEmail,
            role: 'GROUP_LEADER',
            is_active: true,
            created_by: teacherId,
          },
          { onConflict: 'id' }
        )
        .select()
        .single()

      if (profileErr) throw profileErr

      const { data: assignRow, error: assignErr } = await supabase
        .from('grading_assignments')
        .insert([
          {
            class_id: activeClass.id,
            user_id: newUserId,
            assigned_group: Number(newLeaderGroup),
            status: 'ACTIVE',
            created_at: new Date().toISOString(),
          },
        ])
        .select()
        .single()

      if (assignErr) throw assignErr

      setAllProfiles((prev) => [...prev.filter((p) => p.id !== newUserId), profileRow])
      setProfiles((prev) => [...prev.filter((p) => p.id !== newUserId), profileRow])
      setAssignments((prev) => [...prev, assignRow])
      if (!selectedLeaderId) setSelectedLeaderId(newUserId)

      setMessage(
        `Đã tạo xong! Tổ trưởng đăng nhập bằng Mã lớp: "${activeClass.class_code}" | Tên: "${newLeaderName.trim()}" | Mật khẩu: "${newLeaderPassword.trim()}" (Chấm điểm cho Tổ ${newLeaderGroup}).`
      )
      setNewLeaderName('')
      setNewLeaderPassword('123456')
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
        const { data, error } = await supabase
          .from('grading_assignments')
          .update({ assigned_group: Number(assignGroupNumber) })
          .eq('id', existing.id)
          .select()
          .single()

        if (error) throw error
        setAssignments((prev) => prev.map((a) => (a.id === existing.id ? data : a)))
        setMessage(`Đã đổi phân công sang chấm điểm cho Tổ ${assignGroupNumber}.`)
      } else {
        const { data, error } = await supabase
          .from('grading_assignments')
          .insert([
            {
              class_id: activeClass.id,
              user_id: selectedLeaderId,
              assigned_group: Number(assignGroupNumber),
              status: 'ACTIVE',
              created_at: new Date().toISOString(),
            },
          ])
          .select()
          .single()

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
    const { data, error } = await supabase
      .from('grading_assignments')
      .update({ assigned_group: Number(newGroup) })
      .eq('id', assignment.id)
      .select()
      .single()

    if (error) {
      setMessage('Không thể đổi tổ: ' + error.message)
      return
    }

    setAssignments((prev) => prev.map((a) => (a.id === assignment.id ? data : a)))
    setMessage(`Đã chuyển "${getProfileLabel(assignment.user_id)}" sang chấm điểm cho Tổ ${newGroup}.`)
  }

  // Xoay vòng chấm chéo 1 chạm cho toàn bộ Ban cán sự (luôn tránh tự chấm tổ mình)
  async function handleRotateCrossGrading() {
    if (assignments.length === 0 || groupCount < 2) return

    setIsRotatingAssignments(true)
    setMessage('')

    try {
      const updates = assignments.map((a) => {
        const matchedStudent = getStudentByProfile(a.user_id)
        const ownGroup = matchedStudent ? matchedStudent.group_number : null

        let nextGroup = (Number(a.assigned_group) % groupCount) + 1
        if (ownGroup && nextGroup === ownGroup) {
          nextGroup = (nextGroup % groupCount) + 1
        }

        return { id: a.id, assigned_group: nextGroup }
      })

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
      setMessage('Đã xoay vòng chấm chéo cho toàn bộ Ban cán sự thành công!')
    } catch (err) {
      setMessage('Không thể xoay vòng chấm chéo: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsRotatingAssignments(false)
    }
  }

  async function handleRevokeAssignment(assignment) {
    if (!window.confirm('Bạn có chắc muốn thu hồi quyền chấm điểm của tài khoản này không?')) return

    setMessage('')
    const { error } = await supabase
      .from('grading_assignments')
      .update({ revoked_at: new Date().toISOString(), status: 'REVOKED' })
      .eq('id', assignment.id)

    if (error) {
      setMessage('Không thể thu hồi quyền: ' + error.message)
      return
    }

    setAssignments((prev) => prev.filter((a) => a.id !== assignment.id))
    setMessage('Đã thu hồi quyền chấm điểm.')
  }

  // Giáo viên bắt đầu sửa lượt chấm điểm
  function handleStartEditLog(log) {
    setEditingLogId(log.id)
    setEditLogStudentId(String(log.student_id))
    setEditLogCriterionId(String(log.criterion_id))
    setEditLogQuantity(log.quantity)
    setEditLogDate(log.score_date)
    setEditLogNote(log.note || '')
    setMessage('Đang chỉnh sửa lượt chấm điểm. Hãy sửa thông tin ở khung bên trên bảng rồi bấm "Lưu thay đổi".')
    setTimeout(() => {
      editLogFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 50)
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
      const { data, error } = await supabase
        .from('student_score_logs')
        .update({
          student_id: Number(editLogStudentId),
          criterion_id: Number(editLogCriterionId),
          score_date: editLogDate,
          quantity: qty,
          points_per_unit: criterion.points,
          note: editLogNote.trim() || null,
        })
        .eq('id', editingLogId)
        .select()
        .single()

      if (error) throw error

      setScoreLogs((prev) => prev.map((item) => (item.id === editingLogId ? data : item)))
      setEditingLogId(null)
      setMessage(
        `Đã cập nhật lượt chấm thành ${totalPoints > 0 ? '+' + totalPoints : totalPoints} điểm cho "${st?.full_name || 'học sinh'}".`
      )
    } catch (err) {
      setMessage('Không cập nhật được lượt chấm: ' + (err.message || 'Vui lòng thử lại.'))
    } finally {
      setIsUpdatingLog(false)
    }
  }

  async function handleDeleteLog(log) {
    const st = students.find((s) => s.id === log.student_id)
    const stName = st ? st.full_name : `HS #${log.student_id}`
    const ok = window.confirm(
      `Bạn có chắc muốn xóa lượt chấm điểm của "${stName}" ngày ${log.score_date} không?`
    )
    if (!ok) return

    setMessage('')
    try {
      const { error } = await supabase
        .from('student_score_logs')
        .delete()
        .eq('id', log.id)

      if (error) throw error

      setScoreLogs((prev) => prev.filter((item) => item.id !== log.id))
      if (editingLogId === log.id) {
        setEditingLogId(null)
      }
      setMessage(`Đã xóa lượt chấm điểm của "${stName}".`)
    } catch (err) {
      setMessage('Không xóa được lượt chấm: ' + (err.message || 'Vui lòng thử lại.'))
    }
  }

  // Chọn nhanh mốc thời gian (đồng bộ luôn vào 2 ô Từ ngày / Đến ngày để tiện chỉnh thêm)
  function handleSelectPresetTime(preset) {
    setTimeFilter(preset)
    if (preset === 'TODAY') {
      const today = toLocalYMD()
      setCustomStartDate(today)
      setCustomEndDate(today)
    } else if (preset === 'THIS_WEEK') {
      const wk = getCurrentWeekRange()
      setCustomStartDate(wk.start)
      setCustomEndDate(wk.end)
    } else if (preset === 'THIS_MONTH') {
      const mo = getCurrentMonthRange()
      setCustomStartDate(mo.start)
      setCustomEndDate(mo.end)
    }
  }

  function getProfileLabel(userId) {
    const p = allProfiles.find((item) => item.id === userId)
    if (!p) return 'Ban cán sự'
    if (p.role === 'ADMIN') return p.full_name || 'Giáo viên'
    return p.full_name || p.email || 'Ban cán sự'
  }

  // Tìm học sinh tương ứng trong danh sách lớp theo họ tên tài khoản Ban cán sự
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
  const weekRange = getCurrentWeekRange()
  const monthRange = getCurrentMonthRange()

  // Thống kê điểm danh vắng (P/K) theo ngày đang chọn ở chế độ xem từng ngày
  const dailyAttendanceAll = attendanceLogs.filter((a) => a.attendance_date === attFilterDate)
  const dailyPCount = dailyAttendanceAll.filter((a) => a.status === 'P').length
  const dailyKCount = dailyAttendanceAll.filter((a) => a.status === 'K').length

  const dailySessionOptions = Array.from(
    new Set(dailyAttendanceAll.map((a) => a.session_label || 'Buổi sáng'))
  )

  const displayedAttendanceLogs = dailyAttendanceAll
    .filter((a) => {
      if (attFilterGroup !== 'ALL') {
        const st = getStudentInfo(a.student_id)
        const grp = st ? st.group_number : a.group_number
        if (Number(grp) !== Number(attFilterGroup)) return false
      }
      if (attFilterSession !== 'ALL' && (a.session_label || 'Buổi sáng') !== attFilterSession) {
        return false
      }
      return true
    })
    .sort((a, b) => {
      const stA = getStudentInfo(a.student_id)
      const stB = getStudentInfo(b.student_id)
      const grpA = stA ? stA.group_number : a.group_number || 99
      const grpB = stB ? stB.group_number : b.group_number || 99
      if (grpA !== grpB) return grpA - grpB
      const sesCmp = (a.session_label || '').localeCompare(b.session_label || '')
      if (sesCmp !== 0) return sesCmp
      return (stA?.full_name || '').localeCompare(stB?.full_name || '')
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

  // Lọc điểm danh theo kỳ (Tuần này / Tháng này / Tùy chọn / Tất cả) để tổng hợp chuyên cần
  const rangeAttendanceLogs = attendanceLogs.filter((a) => {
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
  if (attSummaryRange === 'THIS_WEEK') {
    attSummaryLabel = `Tuần này (${formatVNDate(weekRange.start)} – ${formatVNDate(weekRange.end)})`
  } else if (attSummaryRange === 'THIS_MONTH') {
    attSummaryLabel = `Tháng này (${formatVNDate(monthRange.start)} – ${formatVNDate(monthRange.end)})`
  } else if (attSummaryRange === 'CUSTOM') {
    if (attStartDate && attEndDate) {
      attSummaryLabel = `Từ ${formatVNDate(attStartDate)} đến ${formatVNDate(attEndDate)}`
    } else if (attStartDate) {
      attSummaryLabel = `Từ ${formatVNDate(attStartDate)} trở đi`
    } else if (attEndDate) {
      attSummaryLabel = `Đến ${formatVNDate(attEndDate)}`
    }
  }

  const studentAttendanceSummary = students
    .filter((st) => (attFilterGroup === 'ALL' ? true : st.group_number === Number(attFilterGroup)))
    .map((st) => {
      const rows = rangeAttendanceLogs.filter((r) => r.student_id === st.id)
      const pCount = rows.filter((r) => r.status === 'P').length
      const kCount = rows.filter((r) => r.status === 'K').length
      const detailText = rows
        .map((r) => `${formatVNDate(r.attendance_date)} (${r.session_label || 'Buổi sáng'}: ${r.status})`)
        .join(', ')
      return {
        ...st,
        pCount,
        kCount,
        totalAbsent: pCount + kCount,
        detailText: detailText || '—',
      }
    })
    .sort(
      (a, b) =>
        b.kCount - a.kCount ||
        b.totalAbsent - a.totalAbsent ||
        a.group_number - b.group_number ||
        a.full_name.localeCompare(b.full_name)
    )

  const summaryTotalP = studentAttendanceSummary.reduce((s, r) => s + r.pCount, 0)
  const summaryTotalK = studentAttendanceSummary.reduce((s, r) => s + r.kCount, 0)

  // Số lượt vắng trong ngày hôm nay (hiển thị nhanh trên thẻ Bảng điều khiển)
  const todayAbsentRows = attendanceLogs.filter((a) => a.attendance_date === todayStr)
  const todayPCount = todayAbsentRows.filter((a) => a.status === 'P').length
  const todayKCount = todayAbsentRows.filter((a) => a.status === 'K').length

  const filteredStudents =
    filterGroup === 'ALL'
      ? students
      : students.filter((s) => s.group_number === Number(filterGroup))

  const allFilteredSelected =
    filteredStudents.length > 0 &&
    filteredStudents.every((s) => selectedStudentIds.includes(s.id))

  // Giữ cố định thứ tự danh sách Ban cán sự theo Tổ sinh hoạt của các em (Tổ 1 -> Tổ 4)
  const displayedAssignments = [...assignments].sort((a, b) => {
    const stA = getStudentByProfile(a.user_id)
    const stB = getStudentByProfile(b.user_id)
    const ownA = stA ? stA.group_number : 999
    const ownB = stB ? stB.group_number : 999
    if (ownA !== ownB) return ownA - ownB
    return getProfileLabel(a.user_id).localeCompare(getProfileLabel(b.user_id))
  })

  const isInvalidCustomRange =
    timeFilter === 'CUSTOM' &&
    Boolean(customStartDate) &&
    Boolean(customEndDate) &&
    customStartDate > customEndDate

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

  // Điểm danh trong đúng phạm vi thời gian của tab Thi đua (để đưa vào sheet ChuyenCan_PK & phiếu phụ huynh)
  const rankingPeriodAttendance = attendanceLogs.filter((a) => {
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

  // Nhãn mô tả khoảng thời gian đang lọc (hiển thị trên giao diện & ghi vào file Excel)
  let activeTimeLabel = 'Tất cả thời gian'
  let exportTimeSlug = `TatCa_${todayStr}`

  if (timeFilter === 'TODAY') {
    activeTimeLabel = `Hôm nay (${formatVNDate(todayStr)})`
    exportTimeSlug = `Ngay_${todayStr}`
  } else if (timeFilter === 'THIS_WEEK') {
    activeTimeLabel = `Tuần này (${formatVNDate(weekRange.start)} – ${formatVNDate(weekRange.end)})`
    exportTimeSlug = `Tuan_${weekRange.start}_den_${weekRange.end}`
  } else if (timeFilter === 'THIS_MONTH') {
    activeTimeLabel = `Tháng này (${formatVNDate(monthRange.start)} – ${formatVNDate(monthRange.end)})`
    exportTimeSlug = `Thang_${todayStr.slice(0, 7)}`
  } else if (timeFilter === 'CUSTOM') {
    if (customStartDate && customEndDate) {
      activeTimeLabel = `Từ ${formatVNDate(customStartDate)} đến ${formatVNDate(customEndDate)}`
      exportTimeSlug = `${customStartDate}_den_${customEndDate}`
    } else if (customStartDate) {
      activeTimeLabel = `Từ ${formatVNDate(customStartDate)} trở đi`
      exportTimeSlug = `Tu_${customStartDate}`
    } else if (customEndDate) {
      activeTimeLabel = `Đến ngày ${formatVNDate(customEndDate)}`
      exportTimeSlug = `Den_${customEndDate}`
    }
  }

  const displayedLogs =
    logGroupFilter === 'ALL'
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
      const pCount = stAtt.filter((a) => a.status === 'P').length
      const kCount = stAtt.filter((a) => a.status === 'K').length
      return {
        ...st,
        logCount: logs.length,
        plus,
        minus,
        total: plus + minus,
        pCount,
        kCount,
      }
    })
    .sort((a, b) => b.total - a.total || a.full_name.localeCompare(b.full_name))

  // Dữ liệu phiếu nhận xét gửi phụ huynh cho học sinh đang chọn
  const selectedParentStudent =
    students.find((s) => String(s.id) === String(selectedParentStudentId)) || students[0] || null
  const parentScoreRow = selectedParentStudent
    ? studentScores.find((s) => s.id === selectedParentStudent.id)
    : null
  const parentAbsentList = selectedParentStudent
    ? rankingPeriodAttendance.filter((a) => a.student_id === selectedParentStudent.id)
    : []

  const parentMessageText = selectedParentStudent
    ? [
        `THÔNG BÁO RÈN LUYỆN & CHUYÊN CẦN – LỚP ${currentClassName} (${currentSchoolYear})`,
        `Phạm vi: ${activeTimeLabel}`,
        `Học sinh: ${selectedParentStudent.full_name} (Tổ ${selectedParentStudent.group_number})`,
        `• Chuyên cần: Vắng có phép (P): ${parentScoreRow?.pCount || 0} lượt | Vắng không phép (K): ${parentScoreRow?.kCount || 0} lượt${
          parentAbsentList.length > 0
            ? ` (${parentAbsentList
                .map((r) => `${formatVNDate(r.attendance_date)} - ${r.session_label || 'Buổi sáng'}: ${r.status}`)
                .join('; ')})`
            : ''
        }`,
        `• Điểm rèn luyện: Cộng ${parentScoreRow?.plus || 0}đ | Trừ ${parentScoreRow?.minus || 0}đ | Tổng: ${
          (parentScoreRow?.total || 0) > 0 ? `+${parentScoreRow?.total}` : parentScoreRow?.total || 0
        }đ`,
        ...(parentExtraNote.trim() ? [`• Lời nhắn từ GVCN: ${parentExtraNote.trim()}`] : []),
      ].join('\n')
    : ''

  async function handleCopyParentMessage() {
    if (!parentMessageText) return
    try {
      await navigator.clipboard.writeText(parentMessageText)
      setMessage(`Đã sao chép phiếu thông báo của "${selectedParentStudent.full_name}" để gửi phụ huynh!`)
    } catch {
      setMessage('Không sao chép tự động được, bạn hãy bôi đen và nhấn Ctrl + C ở khung nhận xét.')
    }
  }

  // Danh sách học sinh cần giáo viên lưu ý trong kỳ đang chọn (có vắng K hoặc điểm trừ)
  const watchlistStudents = students
    .map((st) => {
      const logs = filteredLogs.filter((l) => l.student_id === st.id)
      const minus = logs.filter((l) => l.total_points < 0).reduce((s, l) => s + l.total_points, 0)
      const stAtt = rankingPeriodAttendance.filter((a) => a.student_id === st.id)
      const pCount = stAtt.filter((a) => a.status === 'P').length
      const kCount = stAtt.filter((a) => a.status === 'K').length
      return {
        ...st,
        minus,
        pCount,
        kCount,
      }
    })
    .filter((st) => st.kCount > 0 || st.minus < 0)
    .sort((a, b) => b.kCount - a.kCount || a.minus - b.minus || a.full_name.localeCompare(b.full_name))

  const groupRanking = Array.from({ length: groupCount }, (_, i) => i + 1)
    .map((num) => {
      const members = studentScores.filter((s) => s.group_number === num)
      const plus = members.reduce((s, m) => s + m.plus, 0)
      const minus = members.reduce((s, m) => s + m.minus, 0)
      const total = plus + minus
      return {
        groupNumber: num,
        memberCount: members.length,
        plus,
        minus,
        total,
      }
    })
    .sort((a, b) => b.total - a.total || a.groupNumber - b.groupNumber)

  // Xuất báo cáo thi đua ra file Excel (4 sheet: XepHangTo, DiemCaNhan, ChuyenCan_PK, NhatKyChamDiem)
  function handleExportRankingExcel() {
    if (isInvalidCustomRange) {
      setMessage('Ngày bắt đầu đang lớn hơn ngày kết thúc. Vui lòng chọn lại khoảng ngày hợp lệ trước khi xuất Excel.')
      return
    }

    const safeClassName = (currentClassName || 'Lop').replace(/[/\\?%*:|"<> ]+/g, '_')
    const safeYear = currentSchoolYear.replace(/[/\\?%*:|"<> ]+/g, '-')
    const exportDateDisplay = new Date().toLocaleDateString('vi-VN')

    const wb = XLSX.utils.book_new()

    const groupSheetRows = [
      [`BÁO CÁO THI ĐUA CÁC TỔ – LỚP ${currentClassName.toUpperCase()} – NĂM HỌC ${currentSchoolYear}`],
      [`Phạm vi thống kê: ${activeTimeLabel}`, '', `Ngày xuất: ${exportDateDisplay}`],
      [],
      ['Xếp hạng', 'Tổ', 'Sĩ số', 'Điểm cộng', 'Điểm trừ', 'Tổng điểm'],
      ...groupRanking.map((g, idx) => [
        `Hạng ${idx + 1}`,
        `Tổ ${g.groupNumber}`,
        g.memberCount,
        g.plus,
        g.minus,
        g.total,
      ]),
    ]
    const wsGroups = XLSX.utils.aoa_to_sheet(groupSheetRows)
    wsGroups['!cols'] = [
      { wch: 14 },
      { wch: 12 },
      { wch: 10 },
      { wch: 14 },
      { wch: 14 },
      { wch: 14 },
    ]
    XLSX.utils.book_append_sheet(wb, wsGroups, 'XepHangTo')

    const studentSheetRows = [
      [`BẢNG ĐIỂM CÁ NHÂN HỌC SINH – LỚP ${currentClassName.toUpperCase()} – NĂM HỌC ${currentSchoolYear}`],
      [`Phạm vi thống kê: ${activeTimeLabel}`, '', '', `Ngày xuất: ${exportDateDisplay}`],
      [],
      ['Hạng', 'Họ và tên', 'Giới tính', 'Tổ', 'Vai trò', 'Số lượt chấm', 'Điểm cộng', 'Điểm trừ', 'Tổng điểm'],
      ...studentScores.map((st, idx) => [
        idx + 1,
        st.full_name,
        st.gender || '',
        `Tổ ${st.group_number}`,
        st.group_role || 'Thành viên',
        st.logCount,
        st.plus,
        st.minus,
        st.total,
      ]),
    ]
    const wsStudents = XLSX.utils.aoa_to_sheet(studentSheetRows)
    wsStudents['!cols'] = [
      { wch: 8 },
      { wch: 26 },
      { wch: 11 },
      { wch: 10 },
      { wch: 14 },
      { wch: 14 },
      { wch: 12 },
      { wch: 12 },
      { wch: 12 },
    ]
    XLSX.utils.book_append_sheet(wb, wsStudents, 'DiemCaNhan')

    const attendanceSheetRows = [
      [`TỔNG HỢP CHUYÊN CẦN (P / K) – LỚP ${currentClassName.toUpperCase()} – NĂM HỌC ${currentSchoolYear}`],
      [`Phạm vi thống kê: ${activeTimeLabel}`, '', '', `Ngày xuất: ${exportDateDisplay}`],
      [],
      ['STT', 'Họ và tên', 'Tổ', 'Vắng có phép (P)', 'Vắng không phép (K)', 'Tổng lượt vắng', 'Chi tiết ngày & buổi vắng'],
      ...students
        .slice()
        .sort((a, b) => a.group_number - b.group_number || a.full_name.localeCompare(b.full_name))
        .map((st, idx) => {
          const rows = rankingPeriodAttendance.filter((r) => r.student_id === st.id)
          const pCount = rows.filter((r) => r.status === 'P').length
          const kCount = rows.filter((r) => r.status === 'K').length
          const detailText = rows
            .map((r) => `${formatVNDate(r.attendance_date)} (${r.session_label || 'Buổi sáng'}: ${r.status})`)
            .join(', ')
          return [
            idx + 1,
            st.full_name,
            `Tổ ${st.group_number}`,
            pCount,
            kCount,
            pCount + kCount,
            detailText || '—',
          ]
        }),
    ]
    const wsAttendance = XLSX.utils.aoa_to_sheet(attendanceSheetRows)
    wsAttendance['!cols'] = [
      { wch: 6 },
      { wch: 26 },
      { wch: 10 },
      { wch: 16 },
      { wch: 18 },
      { wch: 15 },
      { wch: 42 },
    ]
    XLSX.utils.book_append_sheet(wb, wsAttendance, 'ChuyenCan_PK')

    const logSheetRows = [
      [`NHẬT KÝ CHI TIẾT CHẤM ĐIỂM – LỚP ${currentClassName.toUpperCase()} – NĂM HỌC ${currentSchoolYear}`],
      [`Phạm vi thống kê: ${activeTimeLabel}`, '', '', `Ngày xuất: ${exportDateDisplay}`],
      [],
      ['STT', 'Ngày', 'Học sinh', 'Tổ', 'Tiêu chí', 'Số lượng', 'Điểm/đơn vị', 'Tổng điểm', 'Người chấm', 'Ghi chú'],
      ...filteredLogs.map((log, idx) => {
        const st = getStudentInfo(log.student_id)
        const totalPts = log.total_points ?? (Number(log.quantity) || 1) * (Number(log.points_per_unit) || 0)
        return [
          idx + 1,
          log.score_date,
          st ? st.full_name : `HS #${log.student_id}`,
          st ? `Tổ ${st.group_number}` : '',
          getCriterionName(log.criterion_id),
          log.quantity,
          log.points_per_unit,
          totalPts,
          getProfileLabel(log.graded_by),
          log.note || '',
        ]
      }),
    ]
    const wsLogs = XLSX.utils.aoa_to_sheet(logSheetRows)
    wsLogs['!cols'] = [
      { wch: 6 },
      { wch: 13 },
      { wch: 24 },
      { wch: 9 },
      { wch: 30 },
      { wch: 10 },
      { wch: 13 },
      { wch: 12 },
      { wch: 22 },
      { wch: 26 },
    ]
    XLSX.utils.book_append_sheet(wb, wsLogs, 'NhatKyChamDiem')

    const fileName = `Bao_Cao_Thi_Dua_Lop_${safeClassName}_${safeYear}_${exportTimeSlug}.xlsx`
    XLSX.writeFile(wb, fileName)
    setMessage(`Đã xuất file báo cáo Excel "${fileName}" (gồm 4 sheet: Xếp hạng tổ, Điểm cá nhân, Chuyên cần P/K, Nhật ký) thành công!`)
  }

  const rankBadges = ['🥇 Hạng 1', '🥈 Hạng 2', '🥉 Hạng 3']
  const roleOptions = ['Thành viên', 'Tổ phó', 'Tổ trưởng']

  if (loading) {
    return <div className="loading-box">Đang tải dữ liệu lớp học...</div>
  }

  return (
    <section className="dashboard-content">
      {activeTab !== 'home' && (
        <div className="sub-nav">
          <button type="button" className="nav-back-btn" onClick={() => setActiveTab('home')}>
            ← Quay lại Bảng điều khiển
          </button>
          <div className="sub-nav-tabs">
            <button
              type="button"
              className={activeTab === 'classes' ? 'tab-btn active' : 'tab-btn'}
              onClick={() => setActiveTab('classes')}
            >
              🏫 Năm học &amp; Lớp ({allClasses.length})
            </button>
            {activeClass && (
              <>
                <button
                  type="button"
                  className={activeTab === 'students' ? 'tab-btn active' : 'tab-btn'}
                  onClick={() => setActiveTab('students')}
                >
                  📋 Học sinh ({students.length})
                </button>
                <button
                  type="button"
                  className={activeTab === 'criteria' ? 'tab-btn active' : 'tab-btn'}
                  onClick={() => setActiveTab('criteria')}
                >
                  ⭐ Tiêu chí ({criteria.length})
                </button>
                <button
                  type="button"
                  className={activeTab === 'leaders' ? 'tab-btn active' : 'tab-btn'}
                  onClick={() => setActiveTab('leaders')}
                >
                  👥 Phân công ({assignments.length})
                </button>
                <button
                  type="button"
                  className={activeTab === 'attendance' ? 'tab-btn active' : 'tab-btn'}
                  onClick={() => setActiveTab('attendance')}
                >
                  📅 Điểm danh ({todayAbsentRows.length})
                </button>
                <button
                  type="button"
                  className={activeTab === 'ranking' ? 'tab-btn active' : 'tab-btn'}
                  onClick={() => setActiveTab('ranking')}
                >
                  🏆 Thi đua
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {message && <div className="status-banner">{message}</div>}

      {/* MÀN HÌNH CHÍNH GIÁO VIÊN */}
      {activeTab === 'home' && (
        <>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              marginBottom: '12px',
            }}
          >
            <div>
              <h2 style={{ margin: 0 }}>
                {activeClass
                  ? `Bảng điều khiển Giáo viên – Lớp ${currentClassName}`
                  : 'Chào mừng Thầy/Cô đến với Lớp Học Hạnh Phúc'}
              </h2>
              <p className="subtitle" style={{ margin: '4px 0 0' }}>
                {activeClass ? (
                  <>
                    Năm học {currentSchoolYear} · {groupCount} tổ · Mã lớp:{' '}
                    <strong style={{ color: '#0369a1' }}>{currentClassCode}</strong> · MK xem điểm HS:{' '}
                    <strong>{activeClass.member_password || '123456'}</strong>
                    {currentLockedDate ? (
                      <>
                        {' '}
                        · 🔒 Khóa sổ đến: <strong>{formatVNDate(currentLockedDate)}</strong>
                      </>
                    ) : null}
                  </>
                ) : (
                  'Hãy tạo lớp học đầu tiên của Thầy/Cô để bắt đầu quản lý.'
                )}
              </p>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="nav-back-btn"
                onClick={() => setShowTeacherPasswordBox((prev) => !prev)}
                title="Đổi mật khẩu tài khoản đăng nhập của Giáo viên"
              >
                🔑 Đổi mật khẩu GV
              </button>

              {activeClass && currentClassCode && (
                <button
                  type="button"
                  className="primary-btn"
                  onClick={() => handleCopyClassLink(activeClass)}
                  title="Sao chép đường link có sẵn Mã lớp để gửi vào nhóm Zalo lớp"
                >
                  🔗 Sao chép link gửi lớp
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
                  style={{
                    padding: '8px 12px',
                    borderRadius: '10px',
                    border: '1px solid #0284c7',
                    background: '#f0f9ff',
                    color: '#0369a1',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                  title="Chuyển nhanh năm học và lớp đang làm việc"
                >
                  {allClasses.map((c) => (
                    <option key={c.id} value={c.id}>
                      Năm học {c.school_year || '2026-2027'} – Lớp {c.name}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                className="nav-back-btn"
                onClick={() => setActiveTab('classes')}
              >
                ➕ Tạo lớp / Năm học mới
              </button>
            </div>
          </div>

          {/* KHÓA SỔ DỮ LIỆU ĐẾN NGÀY */}
          {activeClass && (
            <div
              className="panel"
              style={{
                marginBottom: '18px',
                padding: '12px 16px',
                borderLeft: '4px solid #f59e0b',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
              }}
            >
              <div style={{ fontSize: '14px', color: '#334155' }}>
                <strong>🔒 Khóa sổ dữ liệu lớp {currentClassName}:</strong>{' '}
                {currentLockedDate ? (
                  <>
                    Đang khóa từ ngày <strong>{formatVNDate(currentLockedDate)}</strong> trở về trước (Ban cán sự không sửa/xóa được).
                  </>
                ) : (
                  <span>Chưa khóa ngày nào (Ban cán sự có thể sửa/xóa các ngày đã chấm).</span>
                )}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                <input
                  type="date"
                  value={lockDateInput}
                  onChange={(e) => setLockDateInput(e.target.value)}
                  style={{
                    padding: '6px 10px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                  }}
                />
                <button
                  type="button"
                  className="primary-btn"
                  disabled={isSavingLockDate || !lockDateInput}
                  onClick={() => handleSaveLockDate(lockDateInput)}
                  style={{ padding: '7px 12px', fontSize: '13px', background: '#d97706' }}
                >
                  {isSavingLockDate ? 'Đang lưu...' : '🔒 Chốt khóa sổ'}
                </button>
                {currentLockedDate && (
                  <button
                    type="button"
                    disabled={isSavingLockDate}
                    onClick={() => handleSaveLockDate('')}
                    style={{
                      padding: '7px 12px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      background: '#ffffff',
                      color: '#334155',
                      fontSize: '13px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    🔓 Mở khóa sổ
                  </button>
                )}
              </div>
            </div>
          )}

          {showTeacherPasswordBox && (
            <div
              className="panel"
              style={{ marginBottom: '18px', borderLeft: '4px solid #0f766e' }}
            >
              <div className="sub-nav" style={{ marginBottom: '10px' }}>
                <h3 style={{ margin: 0 }}>🔑 Đổi mật khẩu tài khoản Giáo viên</h3>
                <button
                  type="button"
                  onClick={() => {
                    setShowTeacherPasswordBox(false)
                    setNewTeacherPassword('')
                    setConfirmTeacherPassword('')
                  }}
                  style={{
                    padding: '5px 10px',
                    borderRadius: '6px',
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                    cursor: 'pointer',
                  }}
                >
                  ✕ Đóng
                </button>
              </div>
              <form onSubmit={handleChangeTeacherPassword} className="inline-form">
                <input
                  type="password"
                  placeholder="Mật khẩu mới (từ 6 ký tự trở lên) *"
                  value={newTeacherPassword}
                  onChange={(e) => setNewTeacherPassword(e.target.value)}
                  minLength={6}
                  required
                />
                <input
                  type="password"
                  placeholder="Nhập lại mật khẩu mới *"
                  value={confirmTeacherPassword}
                  onChange={(e) => setConfirmTeacherPassword(e.target.value)}
                  minLength={6}
                  required
                />
                <button
                  type="submit"
                  className="primary-btn"
                  disabled={isUpdatingTeacherPassword}
                >
                  {isUpdatingTeacherPassword ? 'Đang cập nhật...' : '💾 Lưu mật khẩu mới'}
                </button>
              </form>
            </div>
          )}

          <div className="dashboard-grid">
            <button
              type="button"
              className="dashboard-card clickable"
              onClick={() => setActiveTab('classes')}
            >
              <span className="card-icon">🏫</span>
              <h3>Năm học &amp; Lớp học</h3>
              <p>
                {activeClass
                  ? `Lớp ${currentClassName} (${currentSchoolYear}) · Mã lớp: ${currentClassCode}`
                  : 'Tạo lớp mới theo năm học (VD: 6/1, 7/5...)'}
              </p>
              <span className="badge-open">Chọn / Tạo lớp →</span>
            </button>

            {activeClass && (
              <>
                <button
                  type="button"
                  className="dashboard-card clickable"
                  onClick={() => setActiveTab('students')}
                >
                  <span className="card-icon">📋</span>
                  <h3>Danh sách học sinh</h3>
                  <p>Hiện có {students.length} học sinh trong {groupCount} tổ</p>
                  <span className="badge-open">Mở quản lý →</span>
                </button>

                <button
                  type="button"
                  className="dashboard-card clickable"
                  onClick={() => setActiveTab('criteria')}
                >
                  <span className="card-icon">⭐</span>
                  <h3>Tiêu chí rèn luyện</h3>
                  <p>Đang có {criteria.length} tiêu chí cộng/trừ điểm</p>
                  <span className="badge-open">Xem tiêu chí →</span>
                </button>

                <button
                  type="button"
                  className="dashboard-card clickable"
                  onClick={() => setActiveTab('leaders')}
                >
                  <span className="card-icon">👥</span>
                  <h3>Phân công &amp; Mật khẩu HS</h3>
                  <p>
                    {assignments.length} tài khoản Ban cán sự · Cài mật khẩu Cổng Thành viên
                  </p>
                  <span className="badge-open">Quản lý tài khoản →</span>
                </button>

                <button
                  type="button"
                  className="dashboard-card clickable"
                  onClick={() => setActiveTab('attendance')}
                >
                  <span className="card-icon">📅</span>
                  <h3>Điểm danh vắng (P / K)</h3>
                  <p>
                    Hôm nay ({formatVNDate(todayStr)}):{' '}
                    {todayAbsentRows.length === 0
                      ? 'Chưa ghi nhận vắng'
                      : `${todayAbsentRows.length} lượt vắng (P: ${todayPCount}, K: ${todayKCount})`}
                  </p>
                  <span className="badge-open">Xem ngày &amp; tổng hợp kỳ →</span>
                </button>

                <button
                  type="button"
                  className="dashboard-card clickable"
                  onClick={() => setActiveTab('ranking')}
                >
                  <span className="card-icon">🏆</span>
                  <h3>Tổng hợp thi đua</h3>
                  <p>Bảng xếp hạng {groupCount} tổ &amp; điểm cá nhân ({scoreLogs.length} lượt chấm)</p>
                  <span className="badge-open">Xem xếp hạng →</span>
                </button>
              </>
            )}
          </div>
        </>
      )}

      {/* THEO DÕI & THỐNG KÊ ĐIỂM DANH VẮNG MẶT (P / K) THEO NGÀY & KỲ */}
      {activeTab === 'attendance' && activeClass && (
        <>
          <div className="panel" style={{ marginBottom: '20px' }}>
            <div className="sub-nav" style={{ marginBottom: '14px', flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <h2 style={{ margin: 0 }}>
                  📅 Điểm danh &amp; chuyên cần (P / K) – Lớp {currentClassName} ({currentSchoolYear})
                </h2>
                <p className="subtitle" style={{ margin: '4px 0 0' }}>
                  <strong>P</strong> = Vắng có phép · <strong>K</strong> = Vắng không phép (không có tên trong danh sách vắng = đi học đầy đủ).
                </p>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                <button
                  type="button"
                  className="nav-back-btn"
                  onClick={handleRefreshAttendance}
                  disabled={isRefreshingAttendance}
                >
                  {isRefreshingAttendance ? 'Đang cập nhật...' : '🔄 Tải lại dữ liệu'}
                </button>
                <button
                  type="button"
                  className="primary-btn"
                  onClick={handleExportAttendanceExcel}
                >
                  📥 Xuất Excel {attViewMode === 'SUMMARY' ? 'tổng hợp kỳ' : `ngày ${formatVNDate(attFilterDate)}`}
                </button>
              </div>
            </div>

            <div className="filter-bar" style={{ marginBottom: '14px' }}>
              <button
                type="button"
                className={attViewMode === 'DAY' ? 'filter-btn active' : 'filter-btn'}
                onClick={() => setAttViewMode('DAY')}
              >
                📆 Chi tiết theo ngày
              </button>
              <button
                type="button"
                className={attViewMode === 'SUMMARY' ? 'filter-btn active' : 'filter-btn'}
                onClick={() => setAttViewMode('SUMMARY')}
              >
                📊 Tổng hợp tuần / tháng / khoảng ngày
              </button>
            </div>

            {attViewMode === 'DAY' ? (
              <>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: '12px',
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: '10px',
                    padding: '12px 14px',
                    marginBottom: '16px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <label style={{ fontWeight: 700, color: '#0f172a' }}>Chọn ngày:</label>
                    <input
                      type="date"
                      value={attFilterDate}
                      onChange={(e) => {
                        setAttFilterDate(e.target.value)
                        setAttFilterSession('ALL')
                      }}
                      style={{
                        padding: '7px 10px',
                        borderRadius: '8px',
                        border: '1px solid #0284c7',
                        background: '#ffffff',
                        fontWeight: 600,
                      }}
                    />
                    {attFilterDate !== todayStr && (
                      <button
                        type="button"
                        onClick={() => {
                          setAttFilterDate(todayStr)
                          setAttFilterSession('ALL')
                        }}
                        style={{
                          padding: '6px 10px',
                          borderRadius: '8px',
                          border: '1px solid #cbd5e1',
                          background: '#ffffff',
                          cursor: 'pointer',
                          fontSize: '13px',
                          fontWeight: 600,
                        }}
                      >
                        Hôm nay
                      </button>
                    )}
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <label style={{ fontWeight: 600, color: '#334155' }}>Lọc theo tổ:</label>
                    <select
                      value={attFilterGroup}
                      onChange={(e) => setAttFilterGroup(e.target.value)}
                      style={{
                        padding: '7px 10px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                      }}
                    >
                      <option value="ALL">Tất cả ({groupCount} tổ)</option>
                      {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => (
                        <option key={num} value={String(num)}>
                          Tổ {num}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <label style={{ fontWeight: 600, color: '#334155' }}>Buổi / Tiết:</label>
                    <select
                      value={attFilterSession}
                      onChange={(e) => setAttFilterSession(e.target.value)}
                      style={{
                        padding: '7px 10px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                      }}
                    >
                      <option value="ALL">Tất cả buổi/tiết ({dailyAttendanceAll.length})</option>
                      {dailySessionOptions.map((ses) => (
                        <option key={ses} value={ses}>
                          {ses}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                    gap: '12px',
                    marginBottom: '16px',
                  }}
                >
                  <div
                    style={{
                      background: '#f1f5f9',
                      border: '1px solid #cbd5e1',
                      borderRadius: '10px',
                      padding: '12px 14px',
                    }}
                  >
                    <div style={{ fontSize: '13px', color: '#475569' }}>
                      Tổng lượt vắng ngày {formatVNDate(attFilterDate)}
                    </div>
                    <div style={{ fontSize: '22px', fontWeight: 800, color: '#0f172a', marginTop: '4px' }}>
                      {dailyAttendanceAll.length} lượt
                    </div>
                  </div>

                  <div
                    style={{
                      background: '#e0f2fe',
                      border: '1px solid #7dd3fc',
                      borderRadius: '10px',
                      padding: '12px 14px',
                    }}
                  >
                    <div style={{ fontSize: '13px', color: '#0369a1', fontWeight: 600 }}>
                      Vắng có phép (P)
                    </div>
                    <div style={{ fontSize: '22px', fontWeight: 800, color: '#0369a1', marginTop: '4px' }}>
                      {dailyPCount} lượt
                    </div>
                  </div>

                  <div
                    style={{
                      background: '#fee2e2',
                      border: '1px solid #fca5a5',
                      borderRadius: '10px',
                      padding: '12px 14px',
                    }}
                  >
                    <div style={{ fontSize: '13px', color: '#b91c1c', fontWeight: 600 }}>
                      Vắng không phép (K)
                    </div>
                    <div style={{ fontSize: '22px', fontWeight: 800, color: '#b91c1c', marginTop: '4px' }}>
                      {dailyKCount} lượt
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }}>
                  {attendanceGroupSummary.map((g) => (
                    <span
                      key={g.groupNumber}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '999px',
                        fontSize: '13px',
                        fontWeight: 600,
                        background: g.total === 0 ? '#dcfce7' : '#fffbeb',
                        color: g.total === 0 ? '#15803d' : '#92400e',
                        border: g.total === 0 ? '1px solid #86efac' : '1px solid #fcd34d',
                      }}
                    >
                      Tổ {g.groupNumber}:{' '}
                      {g.total === 0 ? 'Đủ sĩ số' : `P: ${g.pCount}, K: ${g.kCount}`}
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
                        <tr>
                          <td colSpan="7" className="empty-cell">
                            Không có học sinh nào vắng trong ngày {formatVNDate(attFilterDate)} theo điều kiện đang lọc.
                          </td>
                        </tr>
                      ) : (
                        displayedAttendanceLogs.map((att, idx) => {
                          const st = getStudentInfo(att.student_id)
                          const grp = st ? st.group_number : att.group_number
                          const isPermitted = att.status === 'P'
                          return (
                            <tr key={att.id}>
                              <td>{idx + 1}</td>
                              <td>
                                <strong>{st ? st.full_name : `HS #${att.student_id}`}</strong>
                              </td>
                              <td>{grp ? `Tổ ${grp}` : '—'}</td>
                              <td>{att.session_label || 'Buổi sáng'}</td>
                              <td>
                                <span
                                  style={{
                                    display: 'inline-block',
                                    padding: '4px 10px',
                                    borderRadius: '999px',
                                    fontWeight: 700,
                                    fontSize: '13px',
                                    background: isPermitted ? '#e0f2fe' : '#fee2e2',
                                    color: isPermitted ? '#0369a1' : '#b91c1c',
                                  }}
                                >
                                  {isPermitted ? 'P – Vắng có phép' : 'K – Vắng không phép'}
                                </span>
                              </td>
                              <td>{getProfileLabel(att.recorded_by)}</td>
                              <td>
                                <button
                                  type="button"
                                  className="danger-link"
                                  onClick={() => handleDeleteAttendanceLog(att)}
                                >
                                  Xóa
                                </button>
                              </td>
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
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: '10px',
                    padding: '12px 14px',
                    marginBottom: '14px',
                  }}
                >
                  <div className="filter-bar" style={{ margin: 0 }}>
                    <button
                      type="button"
                      className={attSummaryRange === 'THIS_WEEK' ? 'filter-btn active' : 'filter-btn'}
                      onClick={() => handleSelectAttSummaryPreset('THIS_WEEK')}
                    >
                      Tuần này
                    </button>
                    <button
                      type="button"
                      className={attSummaryRange === 'THIS_MONTH' ? 'filter-btn active' : 'filter-btn'}
                      onClick={() => handleSelectAttSummaryPreset('THIS_MONTH')}
                    >
                      Tháng này
                    </button>
                    <button
                      type="button"
                      className={attSummaryRange === 'ALL' ? 'filter-btn active' : 'filter-btn'}
                      onClick={() => handleSelectAttSummaryPreset('ALL')}
                    >
                      Tất cả
                    </button>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                    <label style={{ fontSize: '14px', fontWeight: 600, color: '#334155' }}>
                      Từ ngày:
                    </label>
                    <input
                      type="date"
                      value={attStartDate}
                      onChange={(e) => {
                        setAttStartDate(e.target.value)
                        setAttSummaryRange('CUSTOM')
                      }}
                      style={{
                        padding: '5px 8px',
                        borderRadius: '6px',
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                      }}
                    />
                    <label style={{ fontSize: '14px', fontWeight: 600, color: '#334155' }}>
                      Đến ngày:
                    </label>
                    <input
                      type="date"
                      value={attEndDate}
                      onChange={(e) => {
                        setAttEndDate(e.target.value)
                        setAttSummaryRange('CUSTOM')
                      }}
                      style={{
                        padding: '5px 8px',
                        borderRadius: '6px',
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                      }}
                    />
                    <select
                      value={attFilterGroup}
                      onChange={(e) => setAttFilterGroup(e.target.value)}
                      style={{
                        padding: '6px 10px',
                        borderRadius: '8px',
                        border: '1px solid #cbd5e1',
                        background: '#ffffff',
                      }}
                    >
                      <option value="ALL">Tất cả các tổ</option>
                      {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => (
                        <option key={num} value={String(num)}>
                          Tổ {num}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div style={{ fontSize: '14px', color: '#475569', marginBottom: '12px' }}>
                  📌 Kỳ tổng hợp: <strong>{attSummaryLabel}</strong> · Tổng vắng:{' '}
                  <strong>{summaryTotalP + summaryTotalK}</strong> lượt (
                  <strong style={{ color: '#0369a1' }}>P: {summaryTotalP}</strong> ·{' '}
                  <strong style={{ color: '#b91c1c' }}>K: {summaryTotalK}</strong>)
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
                        <tr
                          key={item.id}
                          style={item.kCount > 0 ? { background: '#fef2f2' } : undefined}
                        >
                          <td>{idx + 1}</td>
                          <td><strong>{item.full_name}</strong></td>
                          <td>Tổ {item.group_number}</td>
                          <td>
                            <strong style={{ color: item.pCount > 0 ? '#0369a1' : '#64748b' }}>
                              {item.pCount}
                            </strong>
                          </td>
                          <td>
                            <strong style={{ color: item.kCount > 0 ? '#b91c1c' : '#64748b' }}>
                              {item.kCount}
                            </strong>
                          </td>
                          <td>
                            <strong>{item.totalAbsent}</strong>
                          </td>
                          <td style={{ fontSize: '13px', color: '#334155' }}>{item.detailText}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </>
      )}

      {/* QUẢN LÝ NĂM HỌC & LỚP HỌC (KÍ HIỆU 6/1, 6/2, 7/5...) */}
      {activeTab === 'classes' && (
        <>
          <div className="panel" style={{ marginBottom: '20px' }}>
            <h2>➕ Tạo lớp mới cho năm học</h2>
            <p className="subtitle" style={{ marginBottom: '14px' }}>
              Chọn năm học và đặt tên lớp theo quy ước <strong>Khối / Số lớp</strong> (ví dụ:{' '}
              <strong>6/1, 6/2, 7/5, 8/3, 9/4</strong>). Hệ thống tự tạo Mã lớp riêng cho từng lớp.
            </p>

            <form onSubmit={handleCreateClass} className="inline-form">
              <select
                value={newClassYear}
                onChange={(e) => setNewClassYear(e.target.value)}
                title="Chọn năm học"
              >
                {SCHOOL_YEAR_OPTIONS.map((yr) => (
                  <option key={yr} value={yr}>
                    Năm học {yr}
                  </option>
                ))}
                <option value="CUSTOM">Nhập năm học khác...</option>
              </select>

              {newClassYear === 'CUSTOM' && (
                <input
                  type="text"
                  placeholder="VD: 2035-2036 *"
                  value={customNewYear}
                  onChange={(e) => setCustomNewYear(e.target.value)}
                  style={{ maxWidth: '150px' }}
                  required
                />
              )}

              <select
                value={newClassGrade}
                onChange={(e) => setNewClassGrade(e.target.value)}
                title="Chọn khối"
                style={{ maxWidth: '120px' }}
              >
                <option value="6">Khối 6</option>
                <option value="7">Khối 7</option>
                <option value="8">Khối 8</option>
                <option value="9">Khối 9</option>
              </select>

              <input
                type="number"
                min={1}
                max={30}
                value={newClassNumber}
                onChange={(e) => setNewClassNumber(e.target.value)}
                placeholder="Số lớp *"
                title="Nhập số thứ tự lớp (VD: 1 -> 6/1, 2 -> 6/2)"
                style={{ maxWidth: '110px' }}
                required
              />

              <select
                value={newClassGroups}
                onChange={(e) => setNewClassGroups(Number(e.target.value))}
                title="Số tổ học tập"
                style={{ maxWidth: '130px' }}
              >
                {[2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {n} tổ học tập
                  </option>
                ))}
              </select>

              <button type="submit" className="primary-btn" disabled={isCreatingClass}>
                {isCreatingClass ? 'Đang tạo...' : `+ Tạo lớp ${previewNewClassName}`}
              </button>
            </form>

            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                marginTop: '10px',
                fontSize: '14px',
                color: '#334155',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={activateNewClass}
                onChange={(e) => setActivateNewClass(e.target.checked)}
                style={{ width: '16px', height: '16px' }}
              />
              Chuyển sang làm lớp đang hoạt động ngay sau khi tạo
            </label>
          </div>

          <div className="panel">
            <h2>🏫 Danh sách các Năm học &amp; Lớp của Thầy/Cô ({allClasses.length})</h2>
            <p className="subtitle" style={{ marginBottom: '14px' }}>
              Gửi <strong>Mã lớp</strong> hoặc bấm <strong>🔗 Copy link</strong> để chia sẻ cho Ban cán sự và Thành viên lớp đó truy cập.
            </p>

            {editingClassId && (
              <div
                style={{
                  background: '#f0f9ff',
                  border: '1px solid #7dd3fc',
                  borderRadius: '10px',
                  padding: '14px',
                  marginBottom: '16px',
                }}
              >
                <strong style={{ display: 'block', marginBottom: '10px', color: '#0369a1' }}>
                  ✏️ Chỉnh sửa Năm học, Tên lớp &amp; Mã lớp:
                </strong>
                <form onSubmit={handleSaveEditClass} className="inline-form">
                  <input
                    type="text"
                    list="edit-school-year-list"
                    value={editClassYear}
                    onChange={(e) => setEditClassYear(e.target.value)}
                    placeholder="Năm học (VD: 2026-2027)"
                    style={{ maxWidth: '150px' }}
                    required
                  />
                  <datalist id="edit-school-year-list">
                    {SCHOOL_YEAR_OPTIONS.map((yr) => (
                      <option key={yr} value={yr} />
                    ))}
                  </datalist>

                  <select
                    value={editClassGrade}
                    onChange={(e) => setEditClassGrade(e.target.value)}
                    style={{ maxWidth: '110px' }}
                  >
                    <option value="6">Khối 6</option>
                    <option value="7">Khối 7</option>
                    <option value="8">Khối 8</option>
                    <option value="9">Khối 9</option>
                  </select>

                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={editClassNumber}
                    onChange={(e) => setEditClassNumber(e.target.value)}
                    style={{ maxWidth: '90px' }}
                    required
                  />

                  <select
                    value={editClassGroups}
                    onChange={(e) => setEditClassGroups(Number(e.target.value))}
                    style={{ maxWidth: '110px' }}
                  >
                    {[2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={n}>
                        {n} tổ
                      </option>
                    ))}
                  </select>

                  <input
                    type="text"
                    value={editClassCode}
                    onChange={(e) => setEditClassCode(e.target.value.toUpperCase())}
                    placeholder="Mã lớp *"
                    title="Mã lớp dùng để học sinh/tổ trưởng đăng nhập"
                    style={{ maxWidth: '130px', textTransform: 'uppercase', fontWeight: 600 }}
                    required
                  />

                  <button type="submit" className="primary-btn" disabled={isUpdatingClass}>
                    {isUpdatingClass ? 'Đang lưu...' : 'Lưu thay đổi'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingClassId(null)}
                    style={{
                      padding: '10px 14px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      background: '#ffffff',
                      cursor: 'pointer',
                    }}
                  >
                    Hủy
                  </button>
                </form>
              </div>
            )}

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>STT</th>
                    <th>Năm học</th>
                    <th>Tên lớp</th>
                    <th>Mã lớp &amp; Link</th>
                    <th>Số tổ</th>
                    <th>Trạng thái</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {allClasses.length === 0 ? (
                    <tr>
                      <td colSpan="7" className="empty-cell">
                        Chưa có lớp nào. Hãy tạo lớp đầu tiên ở khung phía trên.
                      </td>
                    </tr>
                  ) : (
                    allClasses.map((cls, idx) => (
                      <tr
                        key={cls.id}
                        style={cls.is_active ? { background: '#f0fdf4' } : undefined}
                      >
                        <td>{idx + 1}</td>
                        <td><strong>{cls.school_year || '2026-2027'}</strong></td>
                        <td><strong>Lớp {cls.name}</strong></td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <code
                              style={{
                                background: '#e0f2fe',
                                color: '#0369a1',
                                padding: '3px 8px',
                                borderRadius: '6px',
                                fontWeight: 700,
                                fontSize: '13px',
                              }}
                            >
                              {cls.class_code || '—'}
                            </code>
                            {cls.class_code && (
                              <button
                                type="button"
                                onClick={() => handleCopyClassLink(cls)}
                                style={{
                                  padding: '3px 8px',
                                  borderRadius: '6px',
                                  border: '1px solid #cbd5e1',
                                  background: '#ffffff',
                                  color: '#334155',
                                  cursor: 'pointer',
                                  fontSize: '12px',
                                  fontWeight: 600,
                                }}
                                title="Sao chép đường link gửi học sinh"
                              >
                                🔗 Copy link
                              </button>
                            )}
                          </div>
                        </td>
                        <td>{cls.groups_count || 4} tổ</td>
                        <td>
                          {cls.is_active ? (
                            <span
                              style={{
                                display: 'inline-block',
                                padding: '5px 12px',
                                borderRadius: '999px',
                                background: '#dcfce7',
                                color: '#15803d',
                                fontWeight: 700,
                                fontSize: '13px',
                              }}
                            >
                              ✓ Đang hoạt động
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={isSwitchingClass}
                              onClick={() => handleActivateClass(cls)}
                              style={{
                                padding: '6px 12px',
                                borderRadius: '8px',
                                border: '1px solid #0284c7',
                                background: '#e0f2fe',
                                color: '#0369a1',
                                fontWeight: 600,
                                cursor: 'pointer',
                                fontSize: '13px',
                              }}
                            >
                              🔄 Chọn làm lớp hiện tại
                            </button>
                          )}
                        </td>
                        <td>
                          <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                            <button
                              type="button"
                              onClick={() => handleStartEditClass(cls)}
                              style={{
                                padding: '4px 10px',
                                borderRadius: '6px',
                                border: '1px solid #0284c7',
                                background: '#e0f2fe',
                                color: '#0369a1',
                                cursor: 'pointer',
                                fontWeight: 600,
                              }}
                            >
                              Sửa
                            </button>
                            {(!cls.is_active || allClasses.length === 1) && (
                              <button
                                type="button"
                                className="danger-link"
                                onClick={() => handleDeleteClass(cls)}
                              >
                                Xóa
                              </button>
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

      {/* QUẢN LÝ DANH SÁCH HỌC SINH */}
      {activeTab === 'students' && activeClass && (
        <div className="panel">
          <div className="sub-nav" style={{ marginBottom: '16px' }}>
            <h2 style={{ margin: 0 }}>
              Danh sách học sinh – Lớp {currentClassName} ({currentSchoolYear})
            </h2>
            <button
              type="button"
              className="tab-btn active"
              onClick={() => setShowBulkImport((prev) => !prev)}
            >
              {showBulkImport ? '✕ Đóng khung nhập nhanh' : '📥 Nhập từ Excel / Dán nhiều HS'}
            </button>
          </div>

          {showBulkImport && (
            <div className="bulk-box">
              <div className="bulk-actions">
                <label className="primary-btn" style={{ display: 'inline-block' }}>
                  📂 Chọn file Excel (.xlsx, .csv)
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleExcelUpload}
                    style={{ display: 'none' }}
                  />
                </label>

                <button type="button" className="nav-back-btn" onClick={handleDownloadTemplate}>
                  📄 Tải file Excel mẫu
                </button>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span>Tổ mặc định (nếu không ghi tổ):</span>
                  <select
                    value={defaultBulkGroup}
                    onChange={(e) => {
                      const g = Number(e.target.value)
                      setDefaultBulkGroup(g)
                      if (pasteText) handleParsePaste(pasteText, g)
                    }}
                    style={{ padding: '8px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                  >
                    {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => (
                      <option key={num} value={num}>
                        Tổ {num}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <p style={{ fontSize: '14px', color: '#475569', margin: '10px 0 6px' }}>
                Hoặc <strong>Copy trực tiếp từ Excel / Word rồi dán vào ô dưới</strong> (mỗi dòng 1 học sinh theo thứ tự: <em>Họ tên | Giới tính | Tổ | Vai trò</em>, hoặc chỉ cần dán cột <em>Họ tên</em>):
              </p>

              <textarea
                rows={5}
                className="bulk-textarea"
                placeholder={'Ví dụ:\nNguyễn Văn An\tNam\t1\tTổ trưởng\nTrần Thị Bình\tNữ\t1\tTổ phó\nHoặc chỉ dán tên:\nLê Hoàng Cường'}
                value={pasteText}
                onChange={(e) => handleParsePaste(e.target.value)}
              />

              {bulkPreview.length > 0 && (
                <div style={{ marginTop: '14px' }}>
                  <div className="sub-nav" style={{ marginBottom: '10px' }}>
                    <strong>Xem trước: đã nhận diện {bulkPreview.length} học sinh</strong>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <button
                        type="button"
                        className="nav-back-btn"
                        onClick={() => {
                          setBulkPreview([])
                          setPasteText('')
                        }}
                      >
                        Xóa nháp
                      </button>
                      <button
                        type="button"
                        className="primary-btn"
                        disabled={isBulkSaving}
                        onClick={handleSaveBulkStudents}
                      >
                        {isBulkSaving ? 'Đang lưu...' : `✓ Lưu tất cả (${bulkPreview.length} HS)`}
                      </button>
                    </div>
                  </div>

                  <div className="table-wrap" style={{ maxHeight: '220px', overflowY: 'auto' }}>
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>STT</th>
                          <th>Họ và tên</th>
                          <th>Giới tính</th>
                          <th>Tổ</th>
                          <th>Vai trò</th>
                        </tr>
                      </thead>
                      <tbody>
                        {bulkPreview.map((st, idx) => (
                          <tr key={idx}>
                            <td>{idx + 1}</td>
                            <td>{st.full_name}</td>
                            <td>{st.gender}</td>
                            <td>Tổ {st.group_number}</td>
                            <td>{st.group_role}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          <form onSubmit={handleAddStudent} className="inline-form">
            <input
              type="text"
              placeholder="Họ và tên học sinh *"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
            />
            <input
              type="text"
              placeholder="Mã HS (không bắt buộc)"
              value={studentCode}
              onChange={(e) => setStudentCode(e.target.value)}
            />
            <select value={gender} onChange={(e) => setGender(e.target.value)}>
              <option value="Nam">Nam</option>
              <option value="Nữ">Nữ</option>
            </select>
            <select value={groupNumber} onChange={(e) => setGroupNumber(Number(e.target.value))}>
              {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => (
                <option key={num} value={num}>
                  Tổ {num}
                </option>
              ))}
            </select>
            <select value={groupRole} onChange={(e) => setGroupRole(e.target.value)}>
              {roleOptions.map((role) => (
                <option key={role} value={role}>
                  {role}
                </option>
              ))}
            </select>
            <button type="submit" className="primary-btn" disabled={isSaving}>
              {isSaving ? 'Đang lưu...' : '+ Thêm học sinh'}
            </button>
          </form>

          <div className="sub-nav" style={{ marginBottom: '12px', flexWrap: 'wrap', gap: '10px' }}>
            <div className="filter-bar" style={{ margin: 0 }}>
              <button
                type="button"
                className={filterGroup === 'ALL' ? 'filter-btn active' : 'filter-btn'}
                onClick={() => setFilterGroup('ALL')}
              >
                Tất cả ({students.length})
              </button>
              {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => (
                <button
                  key={num}
                  type="button"
                  className={filterGroup === String(num) ? 'filter-btn active' : 'filter-btn'}
                  onClick={() => setFilterGroup(String(num))}
                >
                  Tổ {num} ({students.filter((s) => s.group_number === num).length})
                </button>
              ))}
            </div>

            {selectedStudentIds.length > 0 && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  background: '#fef2f2',
                  border: '1px solid #fecaca',
                  padding: '6px 12px',
                  borderRadius: '10px',
                }}
              >
                <span style={{ color: '#991b1b', fontWeight: 600, fontSize: '14px' }}>
                  Đã chọn {selectedStudentIds.length} HS
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedStudentIds([])}
                  style={{
                    padding: '5px 10px',
                    borderRadius: '6px',
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                    color: '#334155',
                    cursor: 'pointer',
                    fontSize: '13px',
                  }}
                >
                  Bỏ chọn
                </button>
                <button
                  type="button"
                  disabled={isBulkDeleting}
                  onClick={handleBulkDeleteStudents}
                  style={{
                    padding: '6px 12px',
                    borderRadius: '6px',
                    border: 'none',
                    background: '#dc2626',
                    color: '#ffffff',
                    fontWeight: 600,
                    cursor: 'pointer',
                    fontSize: '13px',
                  }}
                >
                  {isBulkDeleting
                    ? 'Đang xóa...'
                    : `🗑️ Xóa đã chọn (${selectedStudentIds.length})`}
                </button>
              </div>
            )}
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: '40px', textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={handleToggleSelectAllFiltered}
                      title="Chọn / Bỏ chọn tất cả danh sách đang hiển thị"
                      style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                    />
                  </th>
                  <th>STT</th>
                  <th>Họ và tên</th>
                  <th>Giới tính</th>
                  <th>Tổ</th>
                  <th>Vai trò</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filteredStudents.length === 0 ? (
                  <tr>
                    <td colSpan="7" className="empty-cell">
                      Chưa có học sinh nào. Hãy nhập tên ở ô phía trên hoặc dùng nút Nhập từ Excel.
                    </td>
                  </tr>
                ) : (
                  filteredStudents.map((st, idx) => {
                    const isFemale = st.gender === 'Nữ'
                    const currentRole = st.group_role || 'Thành viên'
                    const isChecked = selectedStudentIds.includes(st.id)
                    return (
                      <tr
                        key={st.id}
                        style={isChecked ? { background: '#fef2f2' } : undefined}
                      >
                        <td style={{ textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => handleToggleSelectStudent(st.id)}
                            style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                          />
                        </td>
                        <td>{idx + 1}</td>
                        <td><strong>{st.full_name}</strong></td>
                        <td>
                          <button
                            type="button"
                            title="Bấm để đổi Nam / Nữ"
                            onClick={() =>
                              handleUpdateStudentField(st, 'gender', isFemale ? 'Nam' : 'Nữ')
                            }
                            style={{
                              padding: '5px 12px',
                              borderRadius: '999px',
                              border: isFemale ? '1px solid #f9a8d4' : '1px solid #7dd3fc',
                              background: isFemale ? '#fce7f3' : '#e0f2fe',
                              color: isFemale ? '#be185d' : '#0369a1',
                              fontWeight: 600,
                              cursor: 'pointer',
                              minWidth: '64px',
                            }}
                          >
                            {isFemale ? 'Nữ' : 'Nam'}
                          </button>
                        </td>
                        <td>
                          <select
                            value={st.group_number}
                            onChange={(e) =>
                              handleUpdateStudentField(st, 'group_number', Number(e.target.value))
                            }
                            style={{
                              padding: '6px 10px',
                              borderRadius: '8px',
                              border: '1px solid #cbd5e1',
                              background: '#ffffff',
                              cursor: 'pointer',
                            }}
                          >
                            {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => (
                              <option key={num} value={num}>
                                Tổ {num}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <select
                            value={currentRole}
                            onChange={(e) =>
                              handleUpdateStudentField(st, 'group_role', e.target.value)
                            }
                            style={{
                              padding: '6px 10px',
                              borderRadius: '8px',
                              border:
                                currentRole === 'Tổ trưởng'
                                  ? '1px solid #f59e0b'
                                  : currentRole === 'Tổ phó'
                                  ? '1px solid #38bdf8'
                                  : '1px solid #cbd5e1',
                              background:
                                currentRole === 'Tổ trưởng'
                                  ? '#fef3c7'
                                  : currentRole === 'Tổ phó'
                                  ? '#f0f9ff'
                                  : '#ffffff',
                              fontWeight: currentRole !== 'Thành viên' ? 600 : 400,
                              cursor: 'pointer',
                            }}
                          >
                            {!roleOptions.includes(currentRole) && (
                              <option value={currentRole}>{currentRole}</option>
                            )}
                            {roleOptions.map((role) => (
                              <option key={role} value={role}>
                                {role}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="danger-link"
                            onClick={() => handleDeleteStudent(st)}
                          >
                            Xóa
                          </button>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* QUẢN LÝ TIÊU CHÍ RÈN LUYỆN */}
      {activeTab === 'criteria' && (
        <div className="panel">
          <div className="sub-nav" style={{ marginBottom: '12px', flexWrap: 'wrap', gap: '10px' }}>
            <h2 style={{ margin: 0 }}>Tiêu chí rèn luyện riêng của Thầy/Cô ({criteria.length} tiêu chí)</h2>
            {criteria.length > 0 && (
              <button
                type="button"
                className="nav-back-btn"
                disabled={isCloningCriteria}
                onClick={handleDuplicateAllCriteria}
                title="Nhân bản nhanh bộ tiêu chí để dùng cho năm học hoặc lớp mới"
              >
                {isCloningCriteria ? 'Đang sao chép...' : '📋 Nhân bản bộ tiêu chí'}
              </button>
            )}
          </div>

          <form onSubmit={handleAddCriteria} className="inline-form">
            <input
              type="text"
              placeholder="Tên tiêu chí mới (VD: Phát biểu xây dựng bài) *"
              value={newCriterionName}
              onChange={(e) => setNewCriterionName(e.target.value)}
              required
            />
            <select
              value={newCriterionType}
              onChange={(e) => setNewCriterionType(e.target.value)}
            >
              <option value="PLUS">Cộng điểm (+)</option>
              <option value="MINUS">Trừ điểm (-)</option>
            </select>
            <input
              type="number"
              min={1}
              max={100}
              value={newCriterionPoints}
              onChange={(e) => setNewCriterionPoints(e.target.value)}
              title="Số điểm"
              style={{ maxWidth: '100px' }}
              required
            />
            <input
              type="text"
              list="criterion-unit-suggestions"
              placeholder="Đơn vị (VD: lần, môn)"
              value={newCriterionUnit}
              onChange={(e) => setNewCriterionUnit(e.target.value)}
              style={{ maxWidth: '150px' }}
            />
            <datalist id="criterion-unit-suggestions">
              <option value="lần" />
              <option value="môn" />
              <option value="ngày" />
              <option value="hoạt động" />
              <option value="tiết" />
            </datalist>
            <button type="submit" className="primary-btn" disabled={isAddingCriterion}>
              {isAddingCriterion ? 'Đang thêm...' : '+ Thêm tiêu chí'}
            </button>
          </form>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>STT</th>
                  <th>Tên tiêu chí</th>
                  <th>Điểm</th>
                  <th>Đơn vị</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {criteria.length === 0 ? (
                  <tr>
                    <td colSpan="6" className="empty-cell">
                      Chưa có tiêu chí nào. Hãy thêm tiêu chí mới ở khung phía trên.
                    </td>
                  </tr>
                ) : (
                  criteria.map((c, idx) => (
                    <tr key={c.id} className={!c.is_active ? 'row-inactive' : ''}>
                      <td>{idx + 1}</td>
                      <td><strong>{c.criterion_name}</strong></td>
                      <td>
                        <span className={c.points >= 0 ? 'point-plus' : 'point-minus'}>
                          {c.points > 0 ? `+${c.points}` : c.points}
                        </span>
                      </td>
                      <td>{c.unit || 'lần'}</td>
                      <td>
                        <button
                          type="button"
                          className={c.is_active ? 'toggle-on' : 'toggle-off'}
                          onClick={() => handleToggleCriteria(c)}
                        >
                          {c.is_active ? 'Đang dùng' : 'Đã tắt'}
                        </button>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="danger-link"
                          onClick={() => handleDeleteCriteria(c)}
                        >
                          Xóa
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* QUẢN LÝ MẬT KHẨU THÀNH VIÊN & PHÂN CÔNG BAN CÁN SỰ CHẤM CHÉO */}
      {activeTab === 'leaders' && activeClass && (
        <>
          <div className="panel" style={{ marginBottom: '20px', borderLeft: '4px solid #d97706' }}>
            <div className="sub-nav" style={{ marginBottom: '8px', flexWrap: 'wrap', gap: '8px' }}>
              <h2 style={{ margin: 0 }}>
                🔑 Mật khẩu chung – Cổng Thành viên (Lớp {currentClassName} · Mã lớp: {currentClassCode})
              </h2>
              {currentClassCode && (
                <button
                  type="button"
                  className="nav-back-btn"
                  onClick={() => handleCopyClassLink(activeClass)}
                >
                  🔗 Sao chép link gửi lớp
                </button>
              )}
            </div>
            <p className="subtitle" style={{ marginBottom: '14px' }}>
              Học sinh trong lớp dùng <strong>Mã lớp ({currentClassCode})</strong> + <strong>Mật khẩu chung</strong> này tại cổng <strong>🎒 THÀNH VIÊN</strong> để xem điểm cá nhân (chỉ được xem, không tự đổi mật khẩu).
            </p>
            <form onSubmit={handleSaveMemberPassword} className="inline-form">
              <input
                type="text"
                placeholder="Nhập mật khẩu chung (>= 4 ký tự) *"
                value={memberPasswordInput}
                onChange={(e) => setMemberPasswordInput(e.target.value)}
                style={{ maxWidth: '260px', fontWeight: 600 }}
                required
              />
              <button
                type="submit"
                className="primary-btn"
                disabled={isSavingMemberPassword}
                style={{ background: '#d97706' }}
              >
                {isSavingMemberPassword ? 'Đang lưu...' : '💾 Lưu mật khẩu chung'}
              </button>
            </form>
          </div>

          <div className="panel" style={{ marginBottom: '20px' }}>
            <h2>➕ Tạo tài khoản Tổ trưởng mới</h2>
            <p className="subtitle" style={{ marginBottom: '14px' }}>
              Tổ trưởng đăng nhập bằng <strong>Mã lớp ({currentClassCode})</strong> + <strong>Họ và tên</strong> + <strong>Mật khẩu</strong> bạn cấp.
            </p>
            <form onSubmit={handleCreateLeaderAccount} className="inline-form">
              <input
                type="text"
                list="student-name-suggestions"
                placeholder="Chọn hoặc gõ Họ và tên Tổ trưởng *"
                value={newLeaderName}
                onChange={(e) => {
                  const val = e.target.value
                  setNewLeaderName(val)
                  const matched = students.find((s) => s.full_name === val)
                  if (matched) {
                    const suggestedCrossGroup =
                      groupCount > 1
                        ? (matched.group_number % groupCount) + 1
                        : matched.group_number
                    setNewLeaderGroup(suggestedCrossGroup)
                  }
                }}
                required
              />
              <datalist id="student-name-suggestions">
                {students.map((st) => (
                  <option key={st.id} value={st.full_name} />
                ))}
              </datalist>

              <input
                type="text"
                placeholder="Mật khẩu (>= 6 ký tự) *"
                value={newLeaderPassword}
                onChange={(e) => setNewLeaderPassword(e.target.value)}
                required
              />

              <select
                value={newLeaderGroup}
                onChange={(e) => setNewLeaderGroup(Number(e.target.value))}
              >
                {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => (
                  <option key={num} value={num}>
                    Chấm cho Tổ {num}
                  </option>
                ))}
              </select>

              <button type="submit" className="primary-btn" disabled={isCreatingLeader}>
                {isCreatingLeader ? 'Đang tạo...' : '+ Tạo & Gán tổ'}
              </button>
            </form>
          </div>

          <div className="panel">
            <div className="sub-nav" style={{ marginBottom: '14px', flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <h2 style={{ margin: 0 }}>
                  👥 Phân công chấm chéo Ban cán sự – Lớp {currentClassName} ({currentSchoolYear})
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: '14px', color: '#475569' }}>
                  Mỗi Ban cán sự khi đăng nhập sẽ chỉ thấy và chấm điểm cho thành viên của tổ ở cột <strong>Chấm điểm cho tổ</strong>.
                </p>
              </div>

              {assignments.length > 0 && groupCount > 1 && (
                <button
                  type="button"
                  className="primary-btn"
                  disabled={isRotatingAssignments}
                  onClick={handleRotateCrossGrading}
                  title="Tự động xoay vòng lượt chấm chéo sang tổ kế tiếp (không tự chấm tổ mình)"
                >
                  {isRotatingAssignments ? 'Đang xoay vòng...' : '🔄 Xoay vòng chấm chéo'}
                </button>
              )}
            </div>

            {profiles.length > 0 && (
              <form onSubmit={handleAssignLeader} className="inline-form">
                <select
                  value={selectedLeaderId}
                  onChange={(e) => setSelectedLeaderId(e.target.value)}
                  required
                >
                  {profiles.map((p) => {
                    const matched = students.find(
                      (s) => s.full_name.trim().toLowerCase() === (p.full_name || '').trim().toLowerCase()
                    )
                    return (
                      <option key={p.id} value={p.id}>
                        {p.full_name || p.email || p.id}
                        {matched ? ` (Thuộc Tổ ${matched.group_number})` : ''}
                      </option>
                    )
                  })}
                </select>

                <select
                  value={assignGroupNumber}
                  onChange={(e) => setAssignGroupNumber(Number(e.target.value))}
                >
                  {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => (
                    <option key={num} value={num}>
                      Chấm cho Tổ {num}
                    </option>
                  ))}
                </select>

                <button type="submit" className="primary-btn" disabled={isAssignSaving}>
                  {isAssignSaving ? 'Đang lưu...' : '+ Gán / Cập nhật tổ'}
                </button>
              </form>
            )}

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>STT</th>
                    <th>Ban cán sự (Tên đăng nhập)</th>
                    <th>Thuộc tổ (DS lớp)</th>
                    <th>Chấm điểm cho tổ</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedAssignments.length === 0 ? (
                    <tr>
                      <td colSpan="5" className="empty-cell">
                        Chưa có phân công nào. Hãy tạo tài khoản Tổ trưởng ở khung phía trên.
                      </td>
                    </tr>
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
                          <td>
                            {matchedStudent ? (
                              <span
                                style={{
                                  display: 'inline-block',
                                  padding: '4px 10px',
                                  borderRadius: '999px',
                                  background: '#f1f5f9',
                                  color: '#334155',
                                  fontSize: '13px',
                                  fontWeight: 600,
                                }}
                              >
                                Tổ {matchedStudent.group_number}
                                {matchedStudent.group_role ? ` · ${matchedStudent.group_role}` : ''}
                              </span>
                            ) : (
                              <span style={{ color: '#94a3b8', fontSize: '13px' }}>
                                Tài khoản ngoài DS lớp
                              </span>
                            )}
                          </td>
                          <td>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <select
                                value={a.assigned_group}
                                onChange={(e) => handleChangeAssignedGroup(a, e.target.value)}
                                style={{
                                  padding: '6px 10px',
                                  borderRadius: '8px',
                                  border: isSelfGrading ? '1px solid #f59e0b' : '1px solid #0284c7',
                                  background: isSelfGrading ? '#fffbeb' : '#f0f9ff',
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                }}
                              >
                                {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => (
                                  <option key={num} value={num}>
                                    Chấm Tổ {num}
                                  </option>
                                ))}
                              </select>

                              {isCrossGrading && (
                                <span
                                  style={{
                                    padding: '3px 9px',
                                    borderRadius: '999px',
                                    background: '#dcfce7',
                                    color: '#15803d',
                                    fontSize: '12px',
                                    fontWeight: 600,
                                  }}
                                >
                                  🔀 Chấm chéo
                                </span>
                              )}

                              {isSelfGrading && (
                                <span
                                  style={{
                                    padding: '3px 9px',
                                    borderRadius: '999px',
                                    background: '#fef3c7',
                                    color: '#b45309',
                                    fontSize: '12px',
                                    fontWeight: 600,
                                  }}
                                >
                                  ⚠️ Tự chấm tổ mình
                                </span>
                              )}
                            </div>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="danger-link"
                              onClick={() => handleRevokeAssignment(a)}
                            >
                              Thu hồi quyền
                            </button>
                          </td>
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

      {/* TỔNG HỢP THI ĐUA, CẢNH BÁO CẦN LƯU Ý, PHIẾU PHỤ HUYNH, BỘ LỌC NGÀY, XUẤT EXCEL & NHẬT KÝ */}
      {activeTab === 'ranking' && activeClass && (
        <>
          <div className="panel" style={{ marginBottom: '24px' }}>
            <div className="sub-nav" style={{ marginBottom: '12px', flexWrap: 'wrap', gap: '10px' }}>
              <h2 style={{ margin: 0 }}>
                🏆 Bảng xếp hạng thi đua {groupCount} tổ – Lớp {currentClassName} ({currentSchoolYear})
              </h2>
              <button
                type="button"
                className="primary-btn"
                onClick={handleExportRankingExcel}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
              >
                📥 Xuất báo cáo Excel (4 sheet)
              </button>
            </div>

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '12px',
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                borderRadius: '10px',
                padding: '12px 14px',
                marginBottom: '14px',
              }}
            >
              <div className="filter-bar" style={{ margin: 0 }}>
                <button
                  type="button"
                  className={timeFilter === 'ALL' ? 'filter-btn active' : 'filter-btn'}
                  onClick={() => handleSelectPresetTime('ALL')}
                >
                  Tất cả
                </button>
                <button
                  type="button"
                  className={timeFilter === 'TODAY' ? 'filter-btn active' : 'filter-btn'}
                  onClick={() => handleSelectPresetTime('TODAY')}
                >
                  Hôm nay
                </button>
                <button
                  type="button"
                  className={timeFilter === 'THIS_WEEK' ? 'filter-btn active' : 'filter-btn'}
                  onClick={() => handleSelectPresetTime('THIS_WEEK')}
                >
                  Tuần này
                </button>
                <button
                  type="button"
                  className={timeFilter === 'THIS_MONTH' ? 'filter-btn active' : 'filter-btn'}
                  onClick={() => handleSelectPresetTime('THIS_MONTH')}
                >
                  Tháng này
                </button>
              </div>

              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '4px 10px',
                  borderRadius: '8px',
                  border: timeFilter === 'CUSTOM' ? '1px solid #0284c7' : '1px solid #cbd5e1',
                  background: timeFilter === 'CUSTOM' ? '#e0f2fe' : '#ffffff',
                }}
              >
                <label style={{ fontSize: '14px', fontWeight: 600, color: '#334155' }}>
                  Từ ngày:
                </label>
                <input
                  type="date"
                  value={customStartDate}
                  onChange={(e) => {
                    setCustomStartDate(e.target.value)
                    setTimeFilter('CUSTOM')
                  }}
                  style={{
                    padding: '5px 8px',
                    borderRadius: '6px',
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                  }}
                />
                <label style={{ fontSize: '14px', fontWeight: 600, color: '#334155' }}>
                  Đến ngày:
                </label>
                <input
                  type="date"
                  value={customEndDate}
                  onChange={(e) => {
                    setCustomEndDate(e.target.value)
                    setTimeFilter('CUSTOM')
                  }}
                  style={{
                    padding: '5px 8px',
                    borderRadius: '6px',
                    border: '1px solid #cbd5e1',
                    background: '#ffffff',
                  }}
                />
              </div>
            </div>

            <div
              style={{
                fontSize: '14px',
                color: isInvalidCustomRange ? '#b91c1c' : '#475569',
                marginBottom: '12px',
                fontWeight: isInvalidCustomRange ? 600 : 400,
              }}
            >
              {isInvalidCustomRange
                ? '⚠️ Ngày bắt đầu đang lớn hơn ngày kết thúc. Hãy chọn lại khoảng ngày hợp lệ.'
                : `📅 Đang tổng kết: ${activeTimeLabel} (${filteredLogs.length} lượt chấm)`}
            </div>

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Xếp hạng</th>
                    <th>Tổ</th>
                    <th>Sĩ số</th>
                    <th>Điểm cộng</th>
                    <th>Điểm trừ</th>
                    <th>Tổng điểm</th>
                  </tr>
                </thead>
                <tbody>
                  {groupRanking.map((g, idx) => (
                    <tr key={g.groupNumber}>
                      <td><strong>{rankBadges[idx] || `Hạng ${idx + 1}`}</strong></td>
                      <td><strong>Tổ {g.groupNumber}</strong></td>
                      <td>{g.memberCount} HS</td>
                      <td><span className="point-plus">+{g.plus}</span></td>
                      <td><span className="point-minus">{g.minus}</span></td>
                      <td>
                        <strong className={g.total >= 0 ? 'point-plus' : 'point-minus'}>
                          {g.total > 0 ? `+${g.total}` : g.total}
                        </strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* CẢNH BÁO NHANH HỌC SINH CẦN LƯU Ý (VẮNG K HOẶC ĐIỂM TRỪ) */}
          {watchlistStudents.length > 0 && (
            <div
              className="panel"
              style={{ marginBottom: '24px', borderLeft: '4px solid #dc2626' }}
            >
              <h3 style={{ margin: '0 0 6px', color: '#991b1b' }}>
                ⚠️ Học sinh cần lưu ý ({watchlistStudents.length} HS – {activeTimeLabel})
              </h3>
              <p className="subtitle" style={{ margin: '0 0 12px' }}>
                Tự động tổng hợp các em có vắng không phép (<strong>K</strong>) hoặc điểm trừ trong khoảng thời gian đang chọn để Thầy/Cô tiện nhắc nhở.
              </p>
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>STT</th>
                      <th>Họ và tên</th>
                      <th>Tổ</th>
                      <th>Vắng không phép (K)</th>
                      <th>Vắng có phép (P)</th>
                      <th>Điểm trừ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {watchlistStudents.map((item, idx) => (
                      <tr key={item.id}>
                        <td>{idx + 1}</td>
                        <td><strong>{item.full_name}</strong></td>
                        <td>Tổ {item.group_number}</td>
                        <td>
                          <strong style={{ color: item.kCount > 0 ? '#b91c1c' : '#64748b' }}>
                            {item.kCount}
                          </strong>
                        </td>
                        <td>{item.pCount}</td>
                        <td>
                          <span className="point-minus">{item.minus}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* PHIẾU NHẬN XÉT & TỔNG HỢP GỬI PHỤ HUYNH */}
          {students.length > 0 && (
            <div
              className="panel"
              style={{ marginBottom: '24px', borderLeft: '4px solid #0284c7' }}
            >
              <div className="sub-nav" style={{ marginBottom: '10px', flexWrap: 'wrap', gap: '10px' }}>
                <h3 style={{ margin: 0 }}>✉️ Phiếu tổng hợp gửi phụ huynh ({activeTimeLabel})</h3>
                <button
                  type="button"
                  className="primary-btn"
                  onClick={handleCopyParentMessage}
                >
                  📋 Sao chép gửi phụ huynh
                </button>
              </div>

              <div className="inline-form" style={{ marginBottom: '12px' }}>
                <select
                  value={selectedParentStudentId}
                  onChange={(e) => setSelectedParentStudentId(e.target.value)}
                >
                  {students.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.full_name} (Tổ {st.group_number})
                    </option>
                  ))}
                </select>

                <input
                  type="text"
                  placeholder="Lời nhắn thêm của GVCN (không bắt buộc)"
                  value={parentExtraNote}
                  onChange={(e) => setParentExtraNote(e.target.value)}
                />
              </div>

              <textarea
                rows={5}
                readOnly
                value={parentMessageText}
                className="bulk-textarea"
                style={{ background: '#f8fafc', fontSize: '13.5px' }}
              />
            </div>
          )}

          <div className="panel" style={{ marginBottom: '24px' }}>
            <h3>🌟 Bảng điểm cá nhân học sinh ({studentScores.length} HS)</h3>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Hạng</th>
                    <th>Họ và tên</th>
                    <th>Tổ</th>
                    <th>Lượt chấm</th>
                    <th>Điểm cộng</th>
                    <th>Điểm trừ</th>
                    <th>Tổng điểm</th>
                    <th>Vắng P / K</th>
                  </tr>
                </thead>
                <tbody>
                  {studentScores.map((st, idx) => (
                    <tr key={st.id}>
                      <td>{idx + 1}</td>
                      <td><strong>{st.full_name}</strong></td>
                      <td>Tổ {st.group_number}</td>
                      <td>{st.logCount}</td>
                      <td><span className="point-plus">+{st.plus}</span></td>
                      <td><span className="point-minus">{st.minus}</span></td>
                      <td>
                        <strong className={st.total >= 0 ? 'point-plus' : 'point-minus'}>
                          {st.total > 0 ? `+${st.total}` : st.total}
                        </strong>
                      </td>
                      <td>
                        {st.pCount === 0 && st.kCount === 0 ? (
                          <span style={{ color: '#64748b' }}>—</span>
                        ) : (
                          <span>
                            <strong style={{ color: '#0369a1' }}>P:{st.pCount}</strong> ·{' '}
                            <strong style={{ color: '#b91c1c' }}>K:{st.kCount}</strong>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* NHẬT KÝ CHI TIẾT CÁC LƯỢT CHẤM ĐIỂM (GIÁO VIÊN SỬA / XÓA) */}
          <div className="panel" ref={editLogFormRef}>
            <div className="sub-nav" style={{ marginBottom: '14px' }}>
              <h3 style={{ margin: 0 }}>
                📝 Nhật ký chi tiết các lượt chấm điểm ({displayedLogs.length} lượt)
              </h3>
              <div className="filter-bar" style={{ margin: 0 }}>
                <button
                  type="button"
                  className={logGroupFilter === 'ALL' ? 'filter-btn active' : 'filter-btn'}
                  onClick={() => setLogGroupFilter('ALL')}
                >
                  Tất cả các tổ
                </button>
                {Array.from({ length: groupCount }, (_, i) => i + 1).map((num) => (
                  <button
                    key={num}
                    type="button"
                    className={logGroupFilter === String(num) ? 'filter-btn active' : 'filter-btn'}
                    onClick={() => setLogGroupFilter(String(num))}
                  >
                    Tổ {num}
                  </button>
                ))}
              </div>
            </div>

            {editingLogId && (
              <div
                style={{
                  background: '#f0f9ff',
                  border: '1px solid #7dd3fc',
                  borderRadius: '10px',
                  padding: '14px',
                  marginBottom: '16px',
                }}
              >
                <strong style={{ display: 'block', marginBottom: '10px', color: '#0369a1' }}>
                  ✏️ Đang chỉnh sửa lượt chấm điểm:
                </strong>
                <form onSubmit={handleUpdateLog} className="inline-form">
                  <select
                    value={editLogStudentId}
                    onChange={(e) => setEditLogStudentId(e.target.value)}
                    required
                  >
                    {students.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.full_name} (Tổ {st.group_number})
                      </option>
                    ))}
                  </select>

                  <select
                    value={editLogCriterionId}
                    onChange={(e) => setEditLogCriterionId(e.target.value)}
                    required
                  >
                    {criteria.map((cr) => (
                      <option key={cr.id} value={cr.id}>
                        {cr.criterion_name} ({cr.points > 0 ? `+${cr.points}` : cr.points}đ)
                      </option>
                    ))}
                  </select>

                  <input
                    type="number"
                    min={1}
                    max={150}
                    value={editLogQuantity}
                    onChange={(e) => setEditLogQuantity(e.target.value)}
                    title="Số lần"
                    required
                  />

                  <input
                    type="date"
                    value={editLogDate}
                    onChange={(e) => setEditLogDate(e.target.value)}
                    required
                  />

                  <input
                    type="text"
                    placeholder="Ghi chú (không bắt buộc)"
                    value={editLogNote}
                    onChange={(e) => setEditLogNote(e.target.value)}
                  />

                  <button type="submit" className="primary-btn" disabled={isUpdatingLog}>
                    {isUpdatingLog ? 'Đang lưu...' : 'Lưu thay đổi'}
                  </button>

                  <button
                    type="button"
                    onClick={handleCancelEditLog}
                    style={{
                      padding: '10px 14px',
                      borderRadius: '8px',
                      border: '1px solid #cbd5e1',
                      background: '#ffffff',
                      cursor: 'pointer',
                    }}
                  >
                    Hủy
                  </button>
                </form>
              </div>
            )}

            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Ngày</th>
                    <th>Học sinh</th>
                    <th>Tổ</th>
                    <th>Tiêu chí</th>
                    <th>SL</th>
                    <th>Tổng điểm</th>
                    <th>Người chấm</th>
                    <th>Ghi chú</th>
                    <th>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedLogs.length === 0 ? (
                    <tr>
                      <td colSpan="9" className="empty-cell">
                        Chưa có lượt chấm điểm nào trong khoảng thời gian này.
                      </td>
                    </tr>
                  ) : (
                    displayedLogs.map((log) => {
                      const st = getStudentInfo(log.student_id)
                      return (
                        <tr key={log.id}>
                          <td>{log.score_date}</td>
                          <td><strong>{st ? st.full_name : `HS #${log.student_id}`}</strong></td>
                          <td>{st ? `Tổ ${st.group_number}` : '—'}</td>
                          <td>{getCriterionName(log.criterion_id)}</td>
                          <td>{log.quantity}</td>
                          <td>
                            <span className={log.total_points >= 0 ? 'point-plus' : 'point-minus'}>
                              {log.total_points > 0 ? `+${log.total_points}` : log.total_points}
                            </span>
                          </td>
                          <td>{getProfileLabel(log.graded_by)}</td>
                          <td>{log.note || '—'}</td>
                          <td>
                            <div style={{ display: 'flex', gap: '8px' }}>
                              <button
                                type="button"
                                onClick={() => handleStartEditLog(log)}
                                style={{
                                  padding: '4px 10px',
                                  borderRadius: '6px',
                                  border: '1px solid #0284c7',
                                  background: '#e0f2fe',
                                  color: '#0369a1',
                                  cursor: 'pointer',
                                  fontWeight: 600,
                                }}
                              >
                                Sửa
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteLog(log)}
                                style={{
                                  padding: '4px 10px',
                                  borderRadius: '6px',
                                  border: '1px solid #dc2626',
                                  background: '#fee2e2',
                                  color: '#b91c1c',
                                  cursor: 'pointer',
                                  fontWeight: 600,
                                }}
                              >
                                Xóa
                              </button>
                            </div>
                          </td>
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
    </section>
  )
}