import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { db, isTeamTeacher } from '@/db'

export const useDataStore = defineStore('data', () => {
  const teachers = ref([])
  const taskBooks = ref([])
  const plans = ref([])
  const assessments = ref([])

  async function loadAll() {
    teachers.value = await db.teachers.toArray()
    taskBooks.value = await db.taskBooks.toArray()
    plans.value = await db.plans.toArray()
    assessments.value = await db.assessments.toArray()
  }

  async function loadTeachers() {
    teachers.value = await db.teachers.toArray()
  }

  async function loadTaskBooks() {
    taskBooks.value = await db.taskBooks.toArray()
  }

  async function loadPlans() {
    plans.value = await db.plans.toArray()
  }

  async function loadAssessments() {
    assessments.value = await db.assessments.toArray()
  }

  const teacherMap = computed(() => {
    const map = {}
    teachers.value.forEach(t => { map[t.id] = t.name })
    return map
  })

  /** 团队教师（统一用 isTeamTeacher + role 过滤防离队）
   *  所有页面引用这个，禁止各自写过滤
   */
  const activeTeachers = computed(() =>
    teachers.value.filter(t => isTeamTeacher(t) && (!t.role || (t.role !== 'out' && t.role !== 'left')))
  )

  return {
    teachers,
    activeTeachers,
    taskBooks,
    plans,
    assessments,
    teacherMap,
    loadAll,
    loadTeachers,
    loadTaskBooks,
    loadPlans,
    loadAssessments
  }
})
