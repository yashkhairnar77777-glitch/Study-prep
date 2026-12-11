import {
  Flashcard,
  GoalConfig,
  MockTestAttempt,
  SavedNote,
  SubjectCategory,
  TopicStatus,
} from '../types';
import {
  SyllabusSummary,
  TrackedChapter,
  TrackedTopic,
  SubjectProgressSummary,
  computeSyllabusSummary,
} from './syllabusTracker';

export type MindMapScope = 'combined' | 'syllabus' | 'notes';
export type MindMapLayout = 'tree' | 'radial' | 'force';
export type MindMapNodeKind = 'root' | 'subject' | 'chapter' | 'topic' | 'note' | 'subconcept';

export interface MindMapNodeData {
  id: string;
  label: string;
  fullTitle: string;
  kind: MindMapNodeKind;
  branchIndex: number;
  subjectId?: string;
  subjectName?: string;
  subjectCategory?: SubjectCategory;
  chapterId?: string;
  chapterName?: string;
  textbookRef?: string;
  status?: TopicStatus;
  completedCount?: number;
  totalCount?: number;
  completionPercentage?: number;
  topic?: TrackedTopic;
  chapter?: TrackedChapter;
  subject?: SubjectProgressSummary;
  note?: SavedNote;
  wordCount?: number;
  readingMinutes?: number;
  tags?: string[];
  linkedNoteIds?: string[];
  subconceptSnippet?: string;
  children?: MindMapNodeData[];
}

export interface MindMapCrossLink {
  source: string;
  target: string;
  reason: 'chapter_match' | 'tag_match' | 'subject_match';
}

export interface MindMapBuildResult {
  root: MindMapNodeData;
  crossLinks: MindMapCrossLink[];
  summary: SyllabusSummary;
  stats: {
    totalNodes: number;
    subjectCount: number;
    chapterCount: number;
    topicCount: number;
    noteCount: number;
    linkedNoteCount: number;
  };
}

const WORDS_PER_MINUTE = 200;

export function computeNoteMetrics(content: string): { wordCount: number; readingMinutes: number } {
  const plainText = (content || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#*`>$~_\-\[\]()]/g, ' ')
    .trim();
  const words = plainText ? plainText.split(/\s+/).filter(Boolean) : [];
  const wordCount = words.length;
  const readingMinutes = Math.max(1, Math.ceil(wordCount / WORDS_PER_MINUTE));
  return { wordCount, readingMinutes };
}

export function extractNoteSubconcepts(note: SavedNote, maxItems = 10): Array<{ title: string; snippet: string }> {
  const lines = (note.content || '').split('\n');
  const results: Array<{ title: string; snippet: string }> = [];
  const seen = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw) continue;

    // Markdown headings ##, ###, ####
    const headingMatch = raw.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      const cleaned = headingMatch[1]
        .replace(/[*_`]/g, '')
        .replace(/^\d+[.)]\s*/, '')
        .trim();
      if (cleaned && cleaned.length >= 3 && cleaned.toLowerCase() !== note.title.toLowerCase()) {
        const key = cleaned.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          // Collect next non-empty line as snippet
          let snippet = '';
          for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
            const candidate = lines[j].trim();
            if (candidate && !candidate.startsWith('#') && candidate !== '---') {
              snippet = candidate.replace(/[#*`]/g, '').slice(0, 140);
              break;
            }
          }
          results.push({ title: cleaned.slice(0, 64), snippet });
          if (results.length >= maxItems) break;
        }
      }
      continue;
    }

    // Bold bullet points e.g. "- **Newton's Second Law**: ..."
    const bulletMatch = raw.match(/^[-*•]\s+\*\*([^*]+)\*\*:?\s*(.*)$/);
    if (bulletMatch) {
      const cleaned = bulletMatch[1].trim();
      if (cleaned && cleaned.length >= 3) {
        const key = cleaned.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          results.push({
            title: cleaned.slice(0, 64),
            snippet: (bulletMatch[2] || '').replace(/[*`]/g, '').slice(0, 140),
          });
          if (results.length >= maxItems) break;
        }
      }
    }
  }

  // Fallback to tags if no markdown headings/bold points found
  if (results.length === 0 && Array.isArray(note.tags)) {
    for (const tag of note.tags.slice(0, maxItems)) {
      const clean = tag.trim();
      if (clean && !seen.has(clean.toLowerCase())) {
        seen.add(clean.toLowerCase());
        results.push({ title: `#${clean}`, snippet: `Tagged concept in ${note.subject}` });
      }
    }
  }

  return results;
}

function truncateLabel(text: string, maxLen = 34): string {
  const clean = (text || '').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function noteMatchesChapter(note: SavedNote, ch: TrackedChapter): boolean {
  const titleLower = note.title.toLowerCase();
  const chLower = ch.name.toLowerCase();
  const tagsLower = (note.tags || []).map(t => t.toLowerCase());

  if (titleLower.includes(chLower) || tagsLower.some(t => t.includes(chLower))) {
    return true;
  }

  // Also check significant topic keywords (>= 5 chars) when subjects align
  if (note.subject === ch.subjectCategory) {
    const chWords = chLower
      .split(/[^a-z0-9]+/)
      .filter(w => w.length >= 5 && !['chapter', 'class', 'studies', 'science'].includes(w));
    if (chWords.length > 0 && chWords.some(w => titleLower.includes(w))) {
      return true;
    }
  }

  return false;
}

export interface BuildMindMapOptions {
  goalConfig: GoalConfig;
  topicProgress: Record<string, TopicStatus>;
  notes: SavedNote[];
  flashcards: Flashcard[];
  mockTests: MockTestAttempt[];
  scope: MindMapScope;
  selectedSubjectId: string;
  statusFilter: 'all' | TopicStatus;
  searchQuery: string;
}

export function buildMindMapData(options: BuildMindMapOptions): MindMapBuildResult {
  const {
    goalConfig,
    topicProgress,
    notes,
    flashcards,
    mockTests,
    scope,
    selectedSubjectId,
    statusFilter,
    searchQuery,
  } = options;

  const summary = computeSyllabusSummary(goalConfig, topicProgress, notes, flashcards, mockTests);
  const q = searchQuery.trim().toLowerCase();

  let subjectCount = 0;
  let chapterCount = 0;
  let topicCount = 0;
  let noteCount = 0;
  const linkedNoteIdsGlobal = new Set<string>();
  const crossLinks: MindMapCrossLink[] = [];

  const matchesSearch = (text: string): boolean => !q || text.toLowerCase().includes(q);

  // Pure Study Notes Concept Map OR fallback when syllabus is unavailable
  const effectiveScope: MindMapScope =
    scope === 'syllabus' && !summary.isAvailable ? 'notes' : scope;

  if (effectiveScope === 'notes' || (effectiveScope === 'combined' && !summary.isAvailable)) {
    const bySubject = new Map<string, SavedNote[]>();
    for (const note of notes) {
      if (selectedSubjectId !== 'all' && note.subject !== selectedSubjectId) continue;
      const noteText = `${note.title} ${note.subject} ${(note.tags || []).join(' ')} ${note.content}`;
      if (!matchesSearch(noteText)) continue;

      const list = bySubject.get(note.subject) || [];
      list.push(note);
      bySubject.set(note.subject, list);
    }

    const subjectNodes: MindMapNodeData[] = [];
    let branchIdx = 0;
    for (const [subjectName, subNotes] of bySubject.entries()) {
      const currentBranch = branchIdx++;
      subjectCount += 1;

      const noteNodes: MindMapNodeData[] = subNotes.map(note => {
        noteCount += 1;
        const { wordCount, readingMinutes } = computeNoteMetrics(note.content);
        const subconcepts = extractNoteSubconcepts(note, 8);
        const childNodes: MindMapNodeData[] = subconcepts.map((sc, scIdx) => ({
          id: `subconcept::${note.id}::${scIdx}`,
          label: truncateLabel(sc.title, 30),
          fullTitle: sc.title,
          kind: 'subconcept',
          branchIndex: currentBranch,
          subjectName,
          subjectCategory: note.subject,
          note,
          subconceptSnippet: sc.snippet,
        }));

        return {
          id: `note::${note.id}`,
          label: truncateLabel(note.title, 34),
          fullTitle: note.title,
          kind: 'note',
          branchIndex: currentBranch,
          subjectName,
          subjectCategory: note.subject,
          note,
          wordCount,
          readingMinutes,
          tags: note.tags || [],
          children: childNodes.length > 0 ? childNodes : undefined,
        };
      });

      subjectNodes.push({
        id: `notes-subj::${subjectName}`,
        label: truncateLabel(subjectName, 28),
        fullTitle: subjectName,
        kind: 'subject',
        branchIndex: currentBranch,
        subjectName,
        subjectCategory: subjectName as SubjectCategory,
        totalCount: noteNodes.length,
        children: noteNodes,
      });
    }

    const root: MindMapNodeData = {
      id: 'root',
      label: truncateLabel(notes.length > 0 ? 'Study Notes Map' : 'Study Notes (Empty)', 30),
      fullTitle: `Study Notes Knowledge Map (${notes.length} notes)`,
      kind: 'root',
      branchIndex: -1,
      totalCount: noteCount,
      children: subjectNodes.length > 0 ? subjectNodes : undefined,
    };

    return {
      root,
      crossLinks,
      summary,
      stats: {
        totalNodes: countTreeNodes(root),
        subjectCount,
        chapterCount: 0,
        topicCount: 0,
        noteCount,
        linkedNoteCount: 0,
      },
    };
  }

  // Syllabus OR Combined Mode (verified syllabus available)
  const subjectNodes: MindMapNodeData[] = [];
  const filteredSubjects = summary.subjects.filter(
    sub => selectedSubjectId === 'all' || sub.subjectId === selectedSubjectId || sub.subjectName === selectedSubjectId
  );

  filteredSubjects.forEach((sub, sIdx) => {
    const chapterNodes: MindMapNodeData[] = [];

    for (const ch of sub.chapters) {
      const matchingNotesForChapter =
        effectiveScope === 'combined'
          ? notes.filter(n => noteMatchesChapter(n, ch))
          : [];

      const matchingTopics = ch.topics.filter(t => {
        const statusOk = statusFilter === 'all' || t.status === statusFilter;
        const queryOk =
          !q ||
          t.title.toLowerCase().includes(q) ||
          ch.name.toLowerCase().includes(q) ||
          sub.subjectName.toLowerCase().includes(q);
        return statusOk && queryOk;
      });

      const matchingNoteItems = matchingNotesForChapter.filter(n => {
        if (statusFilter !== 'all') return false; // when filtering by topic mastery, focus on matching topics
        if (!q) return true;
        return (
          n.title.toLowerCase().includes(q) ||
          (n.tags || []).some(tag => tag.toLowerCase().includes(q)) ||
          ch.name.toLowerCase().includes(q)
        );
      });

      if (matchingTopics.length === 0 && matchingNoteItems.length === 0) continue;

      chapterCount += 1;
      const children: MindMapNodeData[] = [];

      for (const topic of matchingTopics) {
        topicCount += 1;
        children.push({
          id: `topic::${topic.id}`,
          label: truncateLabel(topic.title, 34),
          fullTitle: topic.title,
          kind: 'topic',
          branchIndex: sIdx,
          subjectId: sub.subjectId,
          subjectName: sub.subjectName,
          subjectCategory: sub.subjectCategory,
          chapterId: ch.id,
          chapterName: ch.name,
          textbookRef: ch.textbookRef,
          status: topic.status,
          topic,
          linkedNoteIds: matchingNotesForChapter.map(n => n.id),
        });
      }

      for (const note of matchingNoteItems) {
        linkedNoteIdsGlobal.add(note.id);
        noteCount += 1;
        const { wordCount, readingMinutes } = computeNoteMetrics(note.content);
        const subconcepts = extractNoteSubconcepts(note, 6);
        const noteNodeId = `note::${ch.id}::${note.id}`;

        crossLinks.push({
          source: noteNodeId,
          target: `chapter::${ch.id}`,
          reason: 'chapter_match',
        });

        children.push({
          id: noteNodeId,
          label: truncateLabel(note.title, 32),
          fullTitle: note.title,
          kind: 'note',
          branchIndex: sIdx,
          subjectId: sub.subjectId,
          subjectName: sub.subjectName,
          subjectCategory: sub.subjectCategory,
          chapterId: ch.id,
          chapterName: ch.name,
          note,
          wordCount,
          readingMinutes,
          tags: note.tags || [],
          children:
            subconcepts.length > 0
              ? subconcepts.map((sc, scIdx) => ({
                  id: `subconcept::${noteNodeId}::${scIdx}`,
                  label: truncateLabel(sc.title, 28),
                  fullTitle: sc.title,
                  kind: 'subconcept',
                  branchIndex: sIdx,
                  subjectName: sub.subjectName,
                  subjectCategory: sub.subjectCategory,
                  note,
                  subconceptSnippet: sc.snippet,
                }))
              : undefined,
        });
      }

      chapterNodes.push({
        id: `chapter::${ch.id}`,
        label: truncateLabel(ch.name, 30),
        fullTitle: ch.name,
        kind: 'chapter',
        branchIndex: sIdx,
        subjectId: sub.subjectId,
        subjectName: sub.subjectName,
        subjectCategory: sub.subjectCategory,
        chapterId: ch.id,
        chapterName: ch.name,
        textbookRef: ch.textbookRef,
        completedCount: ch.completedCount,
        totalCount: ch.topics.length,
        completionPercentage: ch.completionPercentage,
        chapter: ch,
        linkedNoteIds: matchingNotesForChapter.map(n => n.id),
        children,
      });
    }

    if (chapterNodes.length > 0) {
      subjectCount += 1;
      subjectNodes.push({
        id: `subject::${sub.subjectId}`,
        label: truncateLabel(sub.subjectName, 26),
        fullTitle: sub.subjectName,
        kind: 'subject',
        branchIndex: sIdx,
        subjectId: sub.subjectId,
        subjectName: sub.subjectName,
        subjectCategory: sub.subjectCategory,
        completedCount: sub.completedTopics,
        totalCount: sub.totalTopics,
        completionPercentage: sub.completionPercentage,
        subject: sub,
        children: chapterNodes,
      });
    }
  });

  // Append unlinked Study Notes grouped cleanly so no student notes are hidden in Combined mode
  if (effectiveScope === 'combined' && statusFilter === 'all') {
    const unlinkedNotes = notes.filter(n => {
      if (linkedNoteIdsGlobal.has(n.id)) return false;
      if (selectedSubjectId !== 'all') {
        const subObj = summary.subjects.find(s => s.subjectId === selectedSubjectId);
        if (subObj && n.subject !== subObj.subjectCategory && n.subject !== subObj.subjectName) {
          return false;
        }
      }
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.subject.toLowerCase().includes(q) ||
        (n.tags || []).some(t => t.toLowerCase().includes(q))
      );
    });

    if (unlinkedNotes.length > 0) {
      const notesBranchIdx = subjectNodes.length;
      const noteChildren: MindMapNodeData[] = unlinkedNotes.map(note => {
        noteCount += 1;
        const { wordCount, readingMinutes } = computeNoteMetrics(note.content);
        const subconcepts = extractNoteSubconcepts(note, 6);
        const noteNodeId = `note::unlinked::${note.id}`;

        // Cross-link to matching subject node if present
        const matchingSub = subjectNodes.find(
          s =>
            s.subjectCategory === note.subject ||
            s.subjectName?.toLowerCase() === note.subject.toLowerCase()
        );
        if (matchingSub) {
          crossLinks.push({
            source: noteNodeId,
            target: matchingSub.id,
            reason: 'subject_match',
          });
        }

        return {
          id: noteNodeId,
          label: truncateLabel(note.title, 32),
          fullTitle: note.title,
          kind: 'note',
          branchIndex: notesBranchIdx,
          subjectName: note.subject,
          subjectCategory: note.subject,
          note,
          wordCount,
          readingMinutes,
          tags: note.tags || [],
          children:
            subconcepts.length > 0
              ? subconcepts.map((sc, scIdx) => ({
                  id: `subconcept::${noteNodeId}::${scIdx}`,
                  label: truncateLabel(sc.title, 28),
                  fullTitle: sc.title,
                  kind: 'subconcept',
                  branchIndex: notesBranchIdx,
                  subjectName: note.subject,
                  subjectCategory: note.subject,
                  note,
                  subconceptSnippet: sc.snippet,
                }))
              : undefined,
        };
      });

      subjectCount += 1;
      subjectNodes.push({
        id: 'subject::saved-notes-vault',
        label: 'Personal Study Notes',
        fullTitle: `Personal Study Notes (${unlinkedNotes.length})`,
        kind: 'subject',
        branchIndex: notesBranchIdx,
        subjectName: 'Personal Study Notes',
        totalCount: noteChildren.length,
        children: noteChildren,
      });
    }
  }

  const rootLabel =
    goalConfig.pathType === 'competitive'
      ? `${goalConfig.competitiveExam} Knowledge Map`
      : `${goalConfig.selectedClass || goalConfig.board} Mind Map`;

  const root: MindMapNodeData = {
    id: 'root',
    label: truncateLabel(rootLabel, 30),
    fullTitle: `${goalConfig.label} · ${goalConfig.medium} Medium`,
    kind: 'root',
    branchIndex: -1,
    completedCount: summary.completedTopics,
    totalCount: summary.totalTopics,
    completionPercentage: summary.completionPercentage,
    children: subjectNodes.length > 0 ? subjectNodes : undefined,
  };

  return {
    root,
    crossLinks,
    summary,
    stats: {
      totalNodes: countTreeNodes(root),
      subjectCount,
      chapterCount,
      topicCount,
      noteCount,
      linkedNoteCount: linkedNoteIdsGlobal.size,
    },
  };
}

function countTreeNodes(node: MindMapNodeData): number {
  if (!node.children || node.children.length === 0) return 1;
  return 1 + node.children.reduce((acc, child) => acc + countTreeNodes(child), 0);
}
