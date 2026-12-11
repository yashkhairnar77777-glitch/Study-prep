import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  Network,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Search,
  X,
  Download,
  Image as ImageIcon,
  CheckCircle2,
  Clock,
  RotateCcw,
  Circle,
  BookOpen,
  FileText,
  Sparkles,
  MessageSquare,
  Plus,
  ChevronRight,
  PanelRightClose,
  PanelRightOpen,
  Layers,
  Award,
  ArrowRightLeft,
  ChevronsUpDown,
  GitBranch,
  Orbit,
  Share2,
} from 'lucide-react';
import {
  AppView,
  Flashcard,
  GoalConfig,
  MockTestAttempt,
  SavedNote,
  SubjectCategory,
  TopicStatus,
} from '../types';
import {
  MindMapBuildResult,
  MindMapLayout,
  MindMapNodeData,
  MindMapScope,
  buildMindMapData,
} from '../lib/mindMapBuilder';
import { MarkdownRenderer } from './MarkdownRenderer';

interface MindMapViewProps {
  goalConfig: GoalConfig;
  topicProgress: Record<string, TopicStatus>;
  onUpdateTopicStatus: (topicId: string, status: TopicStatus) => void;
  notes: SavedNote[];
  flashcards: Flashcard[];
  mockTests: MockTestAttempt[];
  onUpdateNotes: (notes: SavedNote[]) => void;
  onStudyTopicWithAi: (prompt: string, subjectName: string) => void;
  onNavigate: (view: AppView) => void;
  onOpenGoalSwitcher: () => void;
  isDark: boolean;
  initialScope?: MindMapScope;
}

const BRANCH_PALETTE_LIGHT = [
  '#6366f1', // Indigo
  '#059669', // Emerald
  '#0284c7', // Sky
  '#d97706', // Amber
  '#7c3aed', // Violet
  '#e11d48', // Rose
  '#0d9488', // Teal
];

const BRANCH_PALETTE_DARK = [
  '#818cf8',
  '#34d399',
  '#38bdf8',
  '#fbbf24',
  '#a78bfa',
  '#fb7185',
  '#2dd4bf',
];

const TOPIC_STATUS_META: Record<
  TopicStatus,
  {
    label: string;
    shortLabel: string;
    glyph: string;
    lightColor: string;
    darkColor: string;
    lightBg: string;
    darkBg: string;
    icon: React.FC<{ className?: string }>;
    btnActive: string;
  }
> = {
  completed: {
    label: 'Completed',
    shortLabel: 'Done',
    glyph: '✓',
    lightColor: '#059669',
    darkColor: '#34d399',
    lightBg: '#ecfdf5',
    darkBg: '#064e3b',
    icon: CheckCircle2,
    btnActive: 'bg-emerald-600 text-white border-emerald-600',
  },
  in_progress: {
    label: 'In progress',
    shortLabel: 'Active',
    glyph: '◷',
    lightColor: '#4f46e5',
    darkColor: '#818cf8',
    lightBg: '#eef2ff',
    darkBg: '#1e1b4b',
    icon: Clock,
    btnActive: 'bg-indigo-600 text-white border-indigo-600',
  },
  needs_revision: {
    label: 'Needs revision',
    shortLabel: 'Revise',
    glyph: '↻',
    lightColor: '#d97706',
    darkColor: '#fbbf24',
    lightBg: '#fffbeb',
    darkBg: '#451a03',
    icon: RotateCcw,
    btnActive: 'bg-amber-600 text-white border-amber-600',
  },
  not_started: {
    label: 'Not started',
    shortLabel: 'Todo',
    glyph: '○',
    lightColor: '#64748b',
    darkColor: '#94a3b8',
    lightBg: '#f8fafc',
    darkBg: '#0f172a',
    icon: Circle,
    btnActive: 'bg-slate-800 text-white border-slate-800 dark:bg-slate-200 dark:text-slate-900',
  },
};

function pruneTreeByCollapse(
  node: MindMapNodeData,
  collapsedIds: Set<string>,
  forceExpandAll: boolean
): MindMapNodeData & { hiddenChildCount?: number; originalChildCount?: number } {
  const rawChildren = node.children || [];
  if (rawChildren.length === 0) {
    return { ...node, originalChildCount: 0, hiddenChildCount: 0 };
  }

  if (!forceExpandAll && collapsedIds.has(node.id)) {
    return {
      ...node,
      children: undefined,
      originalChildCount: rawChildren.length,
      hiddenChildCount: rawChildren.length,
    };
  }

  return {
    ...node,
    originalChildCount: rawChildren.length,
    hiddenChildCount: 0,
    children: rawChildren.map(child => pruneTreeByCollapse(child, collapsedIds, forceExpandAll)),
  };
}

function collectDefaultCollapsedIds(root: MindMapNodeData): Set<string> {
  const ids = new Set<string>();
  const walk = (n: MindMapNodeData) => {
    if ((n.kind === 'chapter' || n.kind === 'note') && n.children && n.children.length > 0) {
      ids.add(n.id);
    }
    n.children?.forEach(walk);
  };
  walk(root);
  return ids;
}

function collectAllBranchIds(root: MindMapNodeData): string[] {
  const ids: string[] = [];
  const walk = (n: MindMapNodeData) => {
    if (n.id !== 'root' && n.children && n.children.length > 0) {
      ids.push(n.id);
    }
    n.children?.forEach(walk);
  };
  walk(root);
  return ids;
}

function findNodeById(root: MindMapNodeData, id: string): MindMapNodeData | null {
  if (root.id === id) return root;
  if (!root.children) return null;
  for (const ch of root.children) {
    const found = findNodeById(ch, id);
    if (found) return found;
  }
  return null;
}

export const MindMapView: React.FC<MindMapViewProps> = ({
  goalConfig,
  topicProgress,
  onUpdateTopicStatus,
  notes,
  flashcards,
  mockTests,
  onUpdateNotes,
  onStudyTopicWithAi,
  onNavigate,
  onOpenGoalSwitcher,
  isDark,
  initialScope = 'combined',
}) => {
  const [scope, setScope] = useState<MindMapScope>(initialScope);
  const [layoutMode, setLayoutMode] = useState<MindMapLayout>('tree');
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | TopicStatus>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const [hasInitializedCollapse, setHasInitializedCollapse] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string>('root');
  const [isInspectorOpen, setIsInspectorOpen] = useState<boolean>(true);
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({
    width: 920,
    height: 620,
  });

  const stageWrapperRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const zoomBehaviorRef = useRef<d3.ZoomBehavior<SVGSVGElement, unknown> | null>(null);
  const simulationRef = useRef<d3.Simulation<any, any> | null>(null);

  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  // Build full graph dataset from verified syllabus + student notes
  const mapResult: MindMapBuildResult = useMemo(
    () =>
      buildMindMapData({
        goalConfig,
        topicProgress,
        notes,
        flashcards,
        mockTests,
        scope,
        selectedSubjectId,
        statusFilter,
        searchQuery,
      }),
    [goalConfig, topicProgress, notes, flashcards, mockTests, scope, selectedSubjectId, statusFilter, searchQuery]
  );

  // Sync initial scope if navigated from Notes or Syllabus
  useEffect(() => {
    setScope(initialScope);
    setHasInitializedCollapse(false);
  }, [initialScope]);

  // Reset collapse heuristic cleanly when goal or scope switches
  useEffect(() => {
    setHasInitializedCollapse(false);
    setSelectedSubjectId('all');
    setSelectedNodeId('root');
  }, [goalConfig.id, scope]);

  useEffect(() => {
    if (hasInitializedCollapse) return;
    if (mapResult.stats.totalNodes > 42) {
      setCollapsedIds(collectDefaultCollapsedIds(mapResult.root));
    } else {
      setCollapsedIds(new Set());
    }
    setHasInitializedCollapse(true);
  }, [hasInitializedCollapse, mapResult]);

  // Prune tree according to collapsed state (auto-expand during active search/status filter)
  const isSearchOrFilterActive =
    searchQuery.trim().length > 0 || statusFilter !== 'all' || selectedSubjectId !== 'all';

  const visibleRoot = useMemo(
    () => pruneTreeByCollapse(mapResult.root, collapsedIds, isSearchOrFilterActive),
    [mapResult.root, collapsedIds, isSearchOrFilterActive]
  );

  const selectedNode = useMemo(
    () => findNodeById(mapResult.root, selectedNodeId) || mapResult.root,
    [mapResult.root, selectedNodeId]
  );

  // Subject dropdown options aligned with current scope
  const subjectFilterOptions = useMemo(() => {
    if (scope === 'notes' || !mapResult.summary.isAvailable) {
      const unique = Array.from(new Set(notes.map(n => n.subject))).sort();
      return unique.map(s => ({ id: s, label: s }));
    }
    return mapResult.summary.subjects.map(s => ({ id: s.subjectId, label: s.subjectName }));
  }, [scope, mapResult.summary, notes]);

  // Track stage container size via ResizeObserver
  useEffect(() => {
    const el = stageWrapperRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 120 && rect.height > 120) {
        setCanvasSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isInspectorOpen]);

  const toggleCollapseNode = useCallback((nodeId: string) => {
    setCollapsedIds(prev => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  }, []);

  const handleExpandAll = () => {
    setCollapsedIds(new Set());
  };

  const handleCollapseToChapters = () => {
    setCollapsedIds(collectDefaultCollapsedIds(mapResult.root));
  };

  const handleFitToScreen = useCallback(() => {
    const svgEl = svgRef.current;
    const zoomBehavior = zoomBehaviorRef.current;
    if (!svgEl || !zoomBehavior) return;
    const svg = d3.select(svgEl);
    const viewportG = svg.select<SVGGElement>('g.mindmap-viewport');
    const gNode = viewportG.node();
    if (!gNode) return;

    const bbox = gNode.getBBox();
    if (!bbox.width || !bbox.height) return;

    const pad = 56;
    const scaleX = (canvasSize.width - pad * 2) / bbox.width;
    const scaleY = (canvasSize.height - pad * 2) / bbox.height;
    const scale = Math.max(0.25, Math.min(1.15, Math.min(scaleX, scaleY)));

    const translateX = canvasSize.width / 2 - scale * (bbox.x + bbox.width / 2);
    const translateY = canvasSize.height / 2 - scale * (bbox.y + bbox.height / 2);

    const transform = d3.zoomIdentity.translate(translateX, translateY).scale(scale);
    const duration = prefersReducedMotion ? 0 : 280;
    svg.transition().duration(duration).call(zoomBehavior.transform, transform);
  }, [canvasSize.height, canvasSize.width, prefersReducedMotion]);

  const handleStepZoom = (factor: number) => {
    const svgEl = svgRef.current;
    const zoomBehavior = zoomBehaviorRef.current;
    if (!svgEl || !zoomBehavior) return;
    const svg = d3.select(svgEl);
    const duration = prefersReducedMotion ? 0 : 180;
    svg.transition().duration(duration).call(zoomBehavior.scaleBy, factor);
  };

  // Render D3 visualization whenever visibleRoot, layoutMode, theme, search, or selection changes
  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    if (simulationRef.current) {
      simulationRef.current.stop();
      simulationRef.current = null;
    }

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const width = canvasSize.width;
    const height = canvasSize.height;
    const palette = isDark ? BRANCH_PALETTE_DARK : BRANCH_PALETTE_LIGHT;
    const surfaceBg = isDark ? '#090e1a' : '#f8fafc';
    const nodeCardBg = isDark ? '#0f172a' : '#ffffff';
    const textPrimary = isDark ? '#f1f5f9' : '#0f172a';
    const textSecondary = isDark ? '#94a3b8' : '#475569';
    const edgeNeutral = isDark ? '#334155' : '#cbd5e1';
    const gridDotColor = isDark ? 'rgba(148, 163, 184, 0.14)' : 'rgba(100, 116, 139, 0.16)';

    svg.attr('viewBox', `0 0 ${width} ${height}`).style('background', surfaceBg);

    // Subtle dot grid pattern in <defs>
    const defs = svg.append('defs');
    const pattern = defs
      .append('pattern')
      .attr('id', 'oryqen-mindmap-dots')
      .attr('width', 24)
      .attr('height', 24)
      .attr('patternUnits', 'userSpaceOnUse');
    pattern.append('circle').attr('cx', 12).attr('cy', 12).attr('r', 1.1).attr('fill', gridDotColor);

    svg
      .append('rect')
      .attr('width', width)
      .attr('height', height)
      .attr('fill', 'url(#oryqen-mindmap-dots)')
      .style('pointer-events', 'none');

    const viewportG = svg.append('g').attr('class', 'mindmap-viewport');

    const zoomBehavior = d3
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.2, 2.8])
      .on('zoom', event => {
        viewportG.attr('transform', event.transform.toString());
        setZoomPercent(Math.round(event.transform.k * 100));
      });

    zoomBehaviorRef.current = zoomBehavior;
    svg.call(zoomBehavior).on('dblclick.zoom', null);

    const q = searchQuery.trim().toLowerCase();
    const isNodeMatch = (d: MindMapNodeData) =>
      !q ||
      d.fullTitle.toLowerCase().includes(q) ||
      (d.subjectName || '').toLowerCase().includes(q) ||
      (d.tags || []).some(t => t.toLowerCase().includes(q));

    const getBranchColor = (d: MindMapNodeData): string => {
      if (d.kind === 'root') return isDark ? '#a78bfa' : '#7c3aed';
      if (d.kind === 'topic' && d.status) {
        return isDark
          ? TOPIC_STATUS_META[d.status].darkColor
          : TOPIC_STATUS_META[d.status].lightColor;
      }
      if (d.kind === 'note') return isDark ? '#2dd4bf' : '#0d9488';
      if (d.kind === 'subconcept') return isDark ? '#38bdf8' : '#0284c7';
      const idx = Math.max(0, d.branchIndex) % palette.length;
      return palette[idx];
    };

    const getNodeGlyph = (d: MindMapNodeData): string => {
      if (d.kind === 'root') return '◈';
      if (d.kind === 'topic' && d.status) return TOPIC_STATUS_META[d.status].glyph;
      if (d.kind === 'note') return '✎';
      if (d.kind === 'subconcept') return '◇';
      if (d.kind === 'chapter') return '§';
      return '●';
    };

    const rootHierarchy = d3.hierarchy(visibleRoot);

    if (layoutMode === 'tree') {
      const treeLayout = d3
        .tree<MindMapNodeData & { hiddenChildCount?: number; originalChildCount?: number }>()
        .nodeSize([44, 250])
        .separation((a, b) => (a.parent === b.parent ? 1 : 1.25));

      const treeData = treeLayout(rootHierarchy);
      const links = treeData.links();
      const nodes = treeData.descendants();

      const linkGen = d3
        .linkHorizontal<
          d3.HierarchyPointLink<MindMapNodeData>,
          d3.HierarchyPointNode<MindMapNodeData>
        >()
        .x(d => d.y)
        .y(d => d.x);

      viewportG
        .append('g')
        .attr('class', 'links')
        .selectAll('path')
        .data(links)
        .join('path')
        .attr('d', linkGen)
        .attr('fill', 'none')
        .attr('stroke', d => {
          const color = getBranchColor(d.target.data);
          return d.target.data.id === selectedNodeId ? color : edgeNeutral;
        })
        .attr('stroke-width', d => (d.target.data.id === selectedNodeId ? 2.4 : 1.5))
        .attr('stroke-opacity', d => (q && !isNodeMatch(d.target.data) ? 0.25 : 0.85))
        .attr('stroke-dasharray', d => (d.target.data.kind === 'note' ? '5,3' : 'none'));

      const nodeG = viewportG
        .append('g')
        .attr('class', 'nodes')
        .selectAll<SVGGElement, d3.HierarchyPointNode<MindMapNodeData & { hiddenChildCount?: number; originalChildCount?: number }>>('g.node')
        .data(nodes)
        .join('g')
        .attr('class', 'node')
        .attr('transform', d => `translate(${d.y},${d.x})`)
        .style('cursor', 'pointer')
        .style('opacity', d => (q && !isNodeMatch(d.data) ? 0.3 : 1))
        .on('click', (event, d) => {
          event.stopPropagation();
          setSelectedNodeId(d.data.id);
          setIsInspectorOpen(true);
        })
        .on('dblclick', (event, d) => {
          event.stopPropagation();
          if ((d.data.originalChildCount || 0) > 0) {
            toggleCollapseNode(d.data.id);
          }
        });

      // Card width proportional to label length
      const boxWidth = (d: d3.HierarchyPointNode<MindMapNodeData>) => {
        const base = d.data.kind === 'root' ? 210 : Math.min(220, Math.max(124, d.data.label.length * 6.8 + 46));
        return base;
      };
      const boxHeight = (d: d3.HierarchyPointNode<MindMapNodeData>) =>
        d.data.kind === 'root' ? 40 : 32;

      // Node card background
      nodeG
        .append('rect')
        .attr('x', d => (d.data.kind === 'root' ? -boxWidth(d) / 2 : -10))
        .attr('y', d => -boxHeight(d) / 2)
        .attr('width', boxWidth)
        .attr('height', boxHeight)
        .attr('rx', d => (d.data.kind === 'root' ? 12 : 9))
        .attr('fill', d => {
          if (d.data.kind === 'root') return isDark ? '#5b21b6' : '#6d28d9';
          if (d.data.id === selectedNodeId) {
            return isDark ? '#1e1b4b' : '#f5f3ff';
          }
          return nodeCardBg;
        })
        .attr('stroke', d => {
          if (d.data.id === selectedNodeId) return isDark ? '#a78bfa' : '#7c3aed';
          return getBranchColor(d.data);
        })
        .attr('stroke-width', d => (d.data.id === selectedNodeId ? 2.4 : 1.3));

      // Semantic glyph
      nodeG
        .append('text')
        .attr('x', d => (d.data.kind === 'root' ? -boxWidth(d) / 2 + 14 : 6))
        .attr('y', 4)
        .attr('font-size', d => (d.data.kind === 'root' ? '13px' : '11px'))
        .attr('font-weight', '700')
        .attr('fill', d => (d.data.kind === 'root' ? '#ffffff' : getBranchColor(d.data)))
        .text(d => getNodeGlyph(d.data));

      // Label text
      nodeG
        .append('text')
        .attr('x', d => (d.data.kind === 'root' ? -boxWidth(d) / 2 + 32 : 22))
        .attr('y', 4)
        .attr('font-size', d => (d.data.kind === 'root' ? '12.5px' : '11.5px'))
        .attr('font-weight', d => (d.data.kind === 'root' || d.data.kind === 'subject' ? '700' : '600'))
        .attr('font-family', 'Plus Jakarta Sans, sans-serif')
        .attr('fill', d => (d.data.kind === 'root' ? '#ffffff' : textPrimary))
        .text(d => d.data.label);

      // Expand/collapse toggle badge on branches with children
      const branchNodes = nodeG.filter(
        d => (d.data.originalChildCount || 0) > 0 && d.data.kind !== 'root'
      );

      const toggleGroup = branchNodes
        .append('g')
        .attr('transform', d => `translate(${boxWidth(d) - 2}, 0)`)
        .style('cursor', 'pointer')
        .on('click', (event, d) => {
          event.stopPropagation();
          toggleCollapseNode(d.data.id);
        });

      toggleGroup
        .append('rect')
        .attr('x', -10)
        .attr('y', -9)
        .attr('width', d => ((d.data.hiddenChildCount || 0) > 0 ? 30 : 18))
        .attr('height', 18)
        .attr('rx', 9)
        .attr('fill', d =>
          (d.data.hiddenChildCount || 0) > 0
            ? getBranchColor(d.data)
            : isDark
            ? '#1e293b'
            : '#f1f5f9'
        )
        .attr('stroke', d => getBranchColor(d.data))
        .attr('stroke-width', 1.1);

      toggleGroup
        .append('text')
        .attr('x', d => ((d.data.hiddenChildCount || 0) > 0 ? 5 : -1))
        .attr('y', 3.5)
        .attr('text-anchor', 'middle')
        .attr('font-size', '10px')
        .attr('font-weight', '700')
        .attr('font-family', 'JetBrains Mono, monospace')
        .attr('fill', d => ((d.data.hiddenChildCount || 0) > 0 ? '#ffffff' : textPrimary))
        .text(d => ((d.data.hiddenChildCount || 0) > 0 ? `+${d.data.hiddenChildCount}` : '−'));
    } else if (layoutMode === 'radial') {
      const leafCount = Math.max(10, rootHierarchy.leaves().length);
      const radius = Math.min(720, Math.max(250, leafCount * 10));

      const radialTree = d3
        .tree<MindMapNodeData & { hiddenChildCount?: number; originalChildCount?: number }>()
        .size([2 * Math.PI, radius])
        .separation((a, b) => (a.parent === b.parent ? 1 : 2) / a.depth);

      const treeData = radialTree(rootHierarchy);
      const links = treeData.links();
      const nodes = treeData.descendants();

      // Subtle concentric orbital guide rings
      const ringsGroup = viewportG.append('g').attr('class', 'orbital-rings');
      [radius * 0.34, radius * 0.68, radius].forEach(r => {
        ringsGroup
          .append('circle')
          .attr('cx', 0)
          .attr('cy', 0)
          .attr('r', r)
          .attr('fill', 'none')
          .attr('stroke', edgeNeutral)
          .attr('stroke-width', 0.9)
          .attr('stroke-dasharray', '4,5')
          .attr('opacity', 0.45);
      });

      const radialLinkGen = d3
        .linkRadial<
          d3.HierarchyPointLink<MindMapNodeData>,
          d3.HierarchyPointNode<MindMapNodeData>
        >()
        .angle(d => d.x)
        .radius(d => d.y);

      viewportG
        .append('g')
        .attr('class', 'links')
        .selectAll('path')
        .data(links)
        .join('path')
        .attr('d', radialLinkGen)
        .attr('fill', 'none')
        .attr('stroke', d =>
          d.target.data.id === selectedNodeId ? getBranchColor(d.target.data) : edgeNeutral
        )
        .attr('stroke-width', d => (d.target.data.id === selectedNodeId ? 2.4 : 1.4))
        .attr('stroke-opacity', d => (q && !isNodeMatch(d.target.data) ? 0.22 : 0.8))
        .attr('stroke-dasharray', d => (d.target.data.kind === 'note' ? '4,3' : 'none'));

      const nodeG = viewportG
        .append('g')
        .attr('class', 'nodes')
        .selectAll<SVGGElement, d3.HierarchyPointNode<MindMapNodeData & { hiddenChildCount?: number; originalChildCount?: number }>>('g.node')
        .data(nodes)
        .join('g')
        .attr('class', 'node')
        .attr('transform', d =>
          d.depth === 0
            ? 'translate(0,0)'
            : `rotate(${(d.x * 180) / Math.PI - 90}) translate(${d.y},0)`
        )
        .style('cursor', 'pointer')
        .style('opacity', d => (q && !isNodeMatch(d.data) ? 0.28 : 1))
        .on('click', (event, d) => {
          event.stopPropagation();
          setSelectedNodeId(d.data.id);
          setIsInspectorOpen(true);
        })
        .on('dblclick', (event, d) => {
          event.stopPropagation();
          if ((d.data.originalChildCount || 0) > 0) {
            toggleCollapseNode(d.data.id);
          }
        });

      nodeG
        .append('circle')
        .attr('r', d => (d.depth === 0 ? 18 : d.data.kind === 'subject' ? 9 : 6.5))
        .attr('fill', d =>
          d.data.id === selectedNodeId
            ? isDark
              ? '#a78bfa'
              : '#7c3aed'
            : getBranchColor(d.data)
        )
        .attr('stroke', nodeCardBg)
        .attr('stroke-width', 2);

      nodeG
        .append('text')
        .attr('dy', d => (d.depth === 0 ? '2.4em' : '0.32em'))
        .attr('x', d => {
          if (d.depth === 0) return 0;
          return d.x < Math.PI === !d.children ? 11 : -11;
        })
        .attr('text-anchor', d => {
          if (d.depth === 0) return 'middle';
          return d.x < Math.PI === !d.children ? 'start' : 'end';
        })
        .attr('transform', d => (d.depth > 0 && d.x >= Math.PI ? 'rotate(180)' : null))
        .attr('font-size', d => (d.depth === 0 ? '12.5px' : '11px'))
        .attr('font-weight', d => (d.depth <= 1 ? '700' : '500'))
        .attr('font-family', 'Plus Jakarta Sans, sans-serif')
        .attr('fill', textPrimary)
        .text(d =>
          (d.data.hiddenChildCount || 0) > 0
            ? `${d.data.label} (+${d.data.hiddenChildCount})`
            : d.data.label
        );
    } else {
      // Interactive Force-Directed Knowledge Graph (shows hierarchy + note cross-links!)
      type SimNode = d3.SimulationNodeDatum & {
        id: string;
        data: MindMapNodeData & { hiddenChildCount?: number; originalChildCount?: number };
        depth: number;
      };
      type SimLink = d3.SimulationLinkDatum<SimNode> & {
        isCrossLink?: boolean;
      };

      const simNodes: SimNode[] = rootHierarchy.descendants().map((d, i) => ({
        id: d.data.id,
        data: d.data,
        depth: d.depth,
        x: Math.cos(i * 0.6) * (60 + d.depth * 85),
        y: Math.sin(i * 0.6) * (60 + d.depth * 85),
      }));

      const nodeMap = new Map(simNodes.map(n => [n.id, n]));
      const simLinks: SimLink[] = rootHierarchy.links().map(l => ({
        source: l.source.data.id,
        target: l.target.data.id,
        isCrossLink: false,
      }));

      // Add cross-links between notes and syllabus chapters when both nodes exist in view
      for (const cl of mapResult.crossLinks) {
        if (nodeMap.has(cl.source) && nodeMap.has(cl.target)) {
          const alreadyHierarchyLinked = simLinks.some(
            sl =>
              (sl.source === cl.source && sl.target === cl.target) ||
              (sl.source === cl.target && sl.target === cl.source)
          );
          if (!alreadyHierarchyLinked) {
            simLinks.push({
              source: cl.source,
              target: cl.target,
              isCrossLink: true,
            });
          }
        }
      }

      const linkLayer = viewportG
        .append('g')
        .attr('class', 'force-links')
        .selectAll('line')
        .data(simLinks)
        .join('line')
        .attr('stroke', d => (d.isCrossLink ? (isDark ? '#2dd4bf' : '#0d9488') : edgeNeutral))
        .attr('stroke-width', d => (d.isCrossLink ? 1.8 : 1.3))
        .attr('stroke-dasharray', d => (d.isCrossLink ? '5,4' : 'none'))
        .attr('stroke-opacity', 0.78);

      const nodeLayer = viewportG
        .append('g')
        .attr('class', 'force-nodes')
        .selectAll<SVGGElement, SimNode>('g.force-node')
        .data(simNodes)
        .join('g')
        .attr('class', 'force-node')
        .style('cursor', 'grab')
        .style('opacity', d => (q && !isNodeMatch(d.data) ? 0.3 : 1))
        .on('click', (event, d) => {
          event.stopPropagation();
          setSelectedNodeId(d.data.id);
          setIsInspectorOpen(true);
        })
        .on('dblclick', (event, d) => {
          event.stopPropagation();
          if ((d.data.originalChildCount || 0) > 0) {
            toggleCollapseNode(d.data.id);
          }
        });

      nodeLayer
        .append('circle')
        .attr('r', d =>
          d.depth === 0 ? 22 : d.data.kind === 'subject' ? 14 : d.data.kind === 'chapter' ? 11 : 8.5
        )
        .attr('fill', d =>
          d.data.id === selectedNodeId
            ? isDark
              ? '#a78bfa'
              : '#7c3aed'
            : getBranchColor(d.data)
        )
        .attr('stroke', nodeCardBg)
        .attr('stroke-width', 2);

      nodeLayer
        .append('text')
        .attr('dy', d => (d.depth === 0 ? 34 : 21))
        .attr('text-anchor', 'middle')
        .attr('font-size', d => (d.depth <= 1 ? '11.5px' : '10.5px'))
        .attr('font-weight', d => (d.depth <= 1 ? '700' : '500'))
        .attr('font-family', 'Plus Jakarta Sans, sans-serif')
        .attr('fill', textPrimary)
        .text(d =>
          (d.data.hiddenChildCount || 0) > 0
            ? `${d.data.label} (+${d.data.hiddenChildCount})`
            : d.data.label
        );

      const sim = d3
        .forceSimulation<SimNode>(simNodes)
        .force(
          'link',
          d3
            .forceLink<SimNode, SimLink>(simLinks)
            .id(d => d.id)
            .distance(d => (d.isCrossLink ? 120 : 88))
            .strength(d => (d.isCrossLink ? 0.35 : 0.7))
        )
        .force('charge', d3.forceManyBody().strength(-250))
        .force('center', d3.forceCenter(0, 0))
        .force('collide', d3.forceCollide<SimNode>().radius(36));

      simulationRef.current = sim;

      const dragBehavior = d3
        .drag<SVGGElement, SimNode>()
        .on('start', (event, d) => {
          if (!event.active) sim.alphaTarget(0.25).restart();
          d.fx = d.x;
          d.fy = d.y;
        })
        .on('drag', (event, d) => {
          d.fx = event.x;
          d.fy = event.y;
        })
        .on('end', (event, d) => {
          if (!event.active) sim.alphaTarget(0);
          d.fx = null;
          d.fy = null;
        });

      nodeLayer.call(dragBehavior);

      sim.on('tick', () => {
        linkLayer
          .attr('x1', d => (d.source as SimNode).x ?? 0)
          .attr('y1', d => (d.source as SimNode).y ?? 0)
          .attr('x2', d => (d.target as SimNode).x ?? 0)
          .attr('y2', d => (d.target as SimNode).y ?? 0);

        nodeLayer.attr('transform', d => `translate(${d.x ?? 0},${d.y ?? 0})`);
      });

      // Run initial ticks silently if reduced motion is enabled
      if (prefersReducedMotion) {
        sim.stop();
        for (let i = 0; i < 80; i++) sim.tick();
        linkLayer
          .attr('x1', d => (d.source as SimNode).x ?? 0)
          .attr('y1', d => (d.source as SimNode).y ?? 0)
          .attr('x2', d => (d.target as SimNode).x ?? 0)
          .attr('y2', d => (d.target as SimNode).y ?? 0);
        nodeLayer.attr('transform', d => `translate(${d.x ?? 0},${d.y ?? 0})`);
      }
    }

    // Center initial viewport smoothly
    requestAnimationFrame(() => {
      if (layoutMode === 'force') {
        svg.call(
          zoomBehavior.transform,
          d3.zoomIdentity.translate(width / 2, height / 2).scale(0.8)
        );
        return;
      }
      const gNode = viewportG.node();
      if (!gNode) return;
      const bbox = gNode.getBBox();
      if (!bbox.width || !bbox.height) {
        const initTransform = d3.zoomIdentity.translate(width / 2, height / 2).scale(0.95);
        svg.call(zoomBehavior.transform, initTransform);
        return;
      }
      const pad = 52;
      const scaleX = (width - pad * 2) / bbox.width;
      const scaleY = (height - pad * 2) / bbox.height;
      const scale = Math.max(0.32, Math.min(1.05, Math.min(scaleX, scaleY)));
      const tx = width / 2 - scale * (bbox.x + bbox.width / 2);
      const ty = height / 2 - scale * (bbox.y + bbox.height / 2);
      svg.call(zoomBehavior.transform, d3.zoomIdentity.translate(tx, ty).scale(scale));
    });

    return () => {
      if (simulationRef.current) {
        simulationRef.current.stop();
        simulationRef.current = null;
      }
    };
  }, [
    visibleRoot,
    layoutMode,
    canvasSize,
    isDark,
    searchQuery,
    selectedNodeId,
    mapResult.crossLinks,
    prefersReducedMotion,
    toggleCollapseNode,
  ]);

  // Export SVG
  const handleExportSvg = () => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(svgEl);
    const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `oryqen-mindmap-${scope}-${Date.now()}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Export High-Res PNG via Canvas rasterization
  const handleExportPng = () => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const serializer = new XMLSerializer();
    const svgStr = serializer.serializeToString(svgEl);
    const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    const img = new window.Image();
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = canvasSize.width * scale;
      canvas.height = canvasSize.height * scale;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = isDark ? '#090e1a' : '#f8fafc';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, canvasSize.width, canvasSize.height);
        canvas.toBlob(pngBlob => {
          if (!pngBlob) return;
          const pngUrl = URL.createObjectURL(pngBlob);
          const a = document.createElement('a');
          a.href = pngUrl;
          a.download = `oryqen-mindmap-${scope}-${Date.now()}.png`;
          a.click();
          URL.revokeObjectURL(pngUrl);
        }, 'image/png');
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const handleCreateNoteForNode = (node: MindMapNodeData) => {
    const subjectCategory = node.subjectCategory || 'General Science';
    const titleBase =
      node.kind === 'topic'
        ? `${node.chapterName || subjectCategory}: ${node.fullTitle}`
        : node.fullTitle;

    const existing = notes.find(n => n.title.toLowerCase() === titleBase.toLowerCase());
    if (existing) {
      setSelectedNodeId(`note::${node.chapterId || 'existing'}::${existing.id}`);
      onNavigate('notes');
      return;
    }

    const newNote: SavedNote = {
      id: `note-mm-${Date.now()}`,
      title: titleBase,
      subject: subjectCategory,
      createdAt: Date.now(),
      tags: Array.from(
        new Set([
          subjectCategory,
          ...(node.chapterName ? [node.chapterName] : []),
          'Mind Map',
        ])
      ),
      content: `## ${node.fullTitle}
${node.chapterName ? `### Chapter: ${node.chapterName}` : ''}
${node.textbookRef ? `- **Reference**: ${node.textbookRef}` : ''}

### Key Concepts
- Core principles and definitions for **${node.fullTitle}**.
- Connect important diagrams, formulas, and cause-and-effect links.

### Exam Practice Checklist
- Summarize the main idea in 3 crisp bullet points.
- Practice 2 application or previous-year questions on this concept.`,
    };

    onUpdateNotes([newNote, ...notes]);
  };

  const allExpanded = collapsedIds.size === 0 && collectAllBranchIds(mapResult.root).length > 0;

  return (
    <div className="h-full overflow-hidden flex flex-col p-3 sm:p-5 md:p-6 gap-4">
      {/* Top Toolbar & Controls */}
      <div className="surface-card rounded-2xl p-3.5 sm:p-4 shrink-0 space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          {/* Title & Scope Switcher */}
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-violet-600/10 dark:bg-violet-500/15 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
                <Network className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h1 className="font-display text-base sm:text-lg font-extrabold text-slate-900 dark:text-white truncate">
                  Visual Mind Map
                </h1>
                <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                  <span>{goalConfig.label}</span>
                  <span aria-hidden="true">·</span>
                  <span>{mapResult.stats.totalNodes} nodes</span>
                  <span aria-hidden="true">·</span>
                  <span>{notes.length} notes</span>
                </div>
              </div>
            </div>

            {/* Scope Segmented Control */}
            <div className="flex items-center p-1 rounded-xl bg-slate-100 dark:bg-[#090e1a] border border-slate-200 dark:border-[#1e2a47] text-xs">
              {(
                [
                  { id: 'combined', label: 'All Knowledge' },
                  { id: 'syllabus', label: 'Syllabus Topics' },
                  { id: 'notes', label: 'Study Notes' },
                ] as const
              ).map(item => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setScope(item.id)}
                  className={`px-3 py-1.5 rounded-lg font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    scope === item.id
                      ? 'bg-white dark:bg-violet-600 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {/* Layout Mode & Actions */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="flex items-center p-1 rounded-xl bg-slate-100 dark:bg-[#090e1a] border border-slate-200 dark:border-[#1e2a47] text-xs">
              <button
                type="button"
                onClick={() => setLayoutMode('tree')}
                className={`px-2.5 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  layoutMode === 'tree'
                    ? 'bg-white dark:bg-violet-600 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
                title="Left-to-Right Mind Map Tree"
              >
                <GitBranch className="w-3.5 h-3.5" />
                <span>Tree Map</span>
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode('radial')}
                className={`px-2.5 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  layoutMode === 'radial'
                    ? 'bg-white dark:bg-violet-600 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
                title="360° Radial Concept Orbit"
              >
                <Orbit className="w-3.5 h-3.5" />
                <span>Radial</span>
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode('force')}
                className={`px-2.5 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  layoutMode === 'force'
                    ? 'bg-white dark:bg-violet-600 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
                title="Draggable Force Knowledge Graph with Note Cross-Links"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Force Graph</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onOpenGoalSwitcher}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-[#1e2a47] bg-white dark:bg-[#090e1a] hover:border-violet-500/40 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              <ArrowRightLeft className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
              <span>Switch Goal</span>
            </button>

            <button
              type="button"
              onClick={() => setIsInspectorOpen(prev => !prev)}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-[#1e2a47] bg-white dark:bg-[#090e1a] hover:border-violet-500/40 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              title={isInspectorOpen ? 'Hide Inspector Panel' : 'Open Inspector Panel'}
            >
              {isInspectorOpen ? (
                <PanelRightClose className="w-3.5 h-3.5 text-slate-500" />
              ) : (
                <PanelRightOpen className="w-3.5 h-3.5 text-violet-500" />
              )}
              <span className="hidden sm:inline">{isInspectorOpen ? 'Hide Panel' : 'Inspector'}</span>
            </button>
          </div>
        </div>

        {/* Filter Row: Search, Subject, Mastery Filter & Branch Controls */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pt-2 border-t border-slate-200/70 dark:border-[#1e2a47]">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400 pointer-events-none" />
              <input
                type="text"
                aria-label="Search mind map topics or study notes"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Search topics, chapters, or notes..."
                className="w-full pl-8 pr-7 py-1.5 rounded-xl border border-slate-200 dark:border-[#1e2a47] bg-slate-50 dark:bg-[#090e1a] text-xs text-slate-900 dark:text-slate-100 outline-none focus:ring-2 focus:ring-violet-500/30"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2 top-1.5 p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              aria-label="Filter mind map by subject"
              value={selectedSubjectId}
              onChange={e => setSelectedSubjectId(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-[#1e2a47] bg-slate-50 dark:bg-[#090e1a] text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none"
            >
              <option value="all">All Subjects ({subjectFilterOptions.length})</option>
              {subjectFilterOptions.map(s => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>

            {scope !== 'notes' && mapResult.summary.isAvailable && (
              <select
                aria-label="Filter topics by mastery status"
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value as 'all' | TopicStatus)}
                className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-[#1e2a47] bg-slate-50 dark:bg-[#090e1a] text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none"
              >
                <option value="all">All Mastery States</option>
                <option value="completed">Completed</option>
                <option value="in_progress">In Progress</option>
                <option value="needs_revision">Needs Revision</option>
                <option value="not_started">Not Started</option>
              </select>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={allExpanded ? handleCollapseToChapters : handleExpandAll}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-[#1e2a47] text-xs font-semibold text-slate-700 dark:text-slate-300 hover:border-violet-500/40 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ChevronsUpDown className="w-3.5 h-3.5 text-violet-500" />
              <span>{allExpanded ? 'Collapse Chapters' : 'Expand All'}</span>
            </button>

            <button
              type="button"
              onClick={handleExportPng}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-[#1e2a47] text-xs font-semibold text-slate-700 dark:text-slate-300 hover:border-violet-500/40 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              title="Download High-Res PNG"
            >
              <ImageIcon className="w-3.5 h-3.5 text-emerald-500" />
              <span>PNG</span>
            </button>

            <button
              type="button"
              onClick={handleExportSvg}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-[#1e2a47] text-xs font-semibold text-slate-700 dark:text-slate-300 hover:border-violet-500/40 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              title="Download Vector SVG"
            >
              <Download className="w-3.5 h-3.5 text-indigo-500" />
              <span>SVG</span>
            </button>
          </div>
        </div>
      </div>

      {/* Two-Zone Sandbox Stage: Interactive D3 Canvas + Right Inspector */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-4 pb-12 md:pb-0">
        {/* Left/Main D3 SVG Stage */}
        <div
          ref={stageWrapperRef}
          className="relative flex-1 min-h-[420px] lg:min-h-0 rounded-2xl border border-slate-200 dark:border-[#1e2a47] overflow-hidden bg-slate-50 dark:bg-[#090e1a]"
        >
          {mapResult.stats.totalNodes <= 1 ? (
            <div className="h-full flex flex-col items-center justify-center p-8 text-center space-y-3">
              <Network className="w-10 h-10 text-violet-500 opacity-60" />
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                {scope === 'notes' && notes.length === 0
                  ? 'No saved study notes yet'
                  : 'No nodes match your current filter'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md leading-relaxed">
                {scope === 'notes' && notes.length === 0
                  ? 'Save notes from AI Tutor or Study Notes to visualize their concept map automatically.'
                  : 'Clear your search filter or switch to All Knowledge to explore your full syllabus and study notes.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {isSearchOrFilterActive && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedSubjectId('all');
                      setStatusFilter('all');
                    }}
                    className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold cursor-pointer"
                  >
                    Reset Filters
                  </button>
                )}
                {notes.length === 0 && (
                  <button
                    type="button"
                    onClick={() => onNavigate('notes')}
                    className="px-4 py-2 rounded-xl border border-slate-200 dark:border-[#1e2a47] bg-white dark:bg-[#0f172a] text-xs font-semibold cursor-pointer"
                  >
                    Go to Study Notes
                  </button>
                )}
              </div>
            </div>
          ) : (
            <svg
              ref={svgRef}
              className="w-full h-full block touch-none select-none"
              role="img"
              aria-label="Interactive D3 Mind Map for Syllabus Topics and Study Notes"
            />
          )}

          {/* Semantic Legend (Bottom-Left, paired icons & labels — never hue-only) */}
          <div className="absolute left-3 bottom-3 hidden sm:flex flex-wrap items-center gap-3 px-3 py-2 rounded-xl bg-white/90 dark:bg-[#0d1527]/90 backdrop-blur-sm border border-slate-200/80 dark:border-[#1e2a47] text-[11px] text-slate-600 dark:text-slate-300 shadow-xs pointer-events-none">
            <span className="inline-flex items-center gap-1 font-medium">
              <span className="text-emerald-600 dark:text-emerald-400 font-bold">✓</span>
              <span>Completed</span>
            </span>
            <span className="inline-flex items-center gap-1 font-medium">
              <span className="text-indigo-600 dark:text-indigo-400 font-bold">◷</span>
              <span>Active</span>
            </span>
            <span className="inline-flex items-center gap-1 font-medium">
              <span className="text-amber-600 dark:text-amber-400 font-bold">↻</span>
              <span>Revise</span>
            </span>
            <span className="inline-flex items-center gap-1 font-medium">
              <span className="text-teal-600 dark:text-teal-400 font-bold">✎</span>
              <span>Study Note</span>
            </span>
            {layoutMode === 'force' && (
              <span className="inline-flex items-center gap-1 font-medium">
                <span className="text-teal-600 dark:text-teal-400 font-mono">---</span>
                <span>Linked Concept</span>
              </span>
            )}
          </div>

          {/* Zoom & Pan HUD (Bottom-Right) */}
          <div className="absolute right-3 bottom-3 flex items-center gap-1 p-1 rounded-xl bg-white/90 dark:bg-[#0d1527]/90 backdrop-blur-sm border border-slate-200/80 dark:border-[#1e2a47] shadow-xs">
            <button
              type="button"
              onClick={() => handleStepZoom(0.8)}
              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              title="Zoom Out"
              aria-label="Zoom Out"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="px-1.5 text-[11px] font-mono font-bold text-slate-700 dark:text-slate-200 tabular-nums min-w-[44px] text-center">
              {zoomPercent}%
            </span>
            <button
              type="button"
              onClick={() => handleStepZoom(1.25)}
              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              title="Zoom In"
              aria-label="Zoom In"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleFitToScreen}
              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer border-l border-slate-200 dark:border-[#1e2a47] ml-0.5 pl-2"
              title="Fit Mind Map to Screen"
              aria-label="Fit Mind Map to Screen"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Right Concept & Controls Inspector */}
        {isInspectorOpen && (
          <aside className="w-full lg:w-[370px] xl:w-[400px] shrink-0 surface-card rounded-2xl p-4 sm:p-5 flex flex-col min-h-[260px] lg:min-h-0 overflow-hidden">
            <div className="flex-1 overflow-y-auto pr-1 space-y-5">
              {/* Node Header */}
              <div className="space-y-1.5 pb-3 border-b border-slate-200/80 dark:border-[#1e2a47]">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <span className="text-violet-600 dark:text-violet-400 uppercase tracking-wide">
                    {selectedNode.kind === 'root'
                      ? 'Goal Overview'
                      : selectedNode.kind === 'subconcept'
                      ? 'Note Concept'
                      : selectedNode.kind}
                  </span>
                  {selectedNode.subjectName && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{selectedNode.subjectName}</span>
                    </>
                  )}
                  {selectedNode.textbookRef && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{selectedNode.textbookRef}</span>
                    </>
                  )}
                </div>
                <h2 className="font-display text-lg font-extrabold text-slate-900 dark:text-white leading-snug">
                  {selectedNode.fullTitle}
                </h2>
              </div>

              {/* Root Overview */}
              {selectedNode.kind === 'root' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl bg-slate-50 dark:bg-[#090e1a] border border-slate-200/80 dark:border-[#1e2a47] p-3">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Subjects</div>
                      <div className="text-xl font-extrabold text-slate-900 dark:text-white tabular-nums">
                        {mapResult.stats.subjectCount}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-[#090e1a] border border-slate-200/80 dark:border-[#1e2a47] p-3">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Chapters</div>
                      <div className="text-xl font-extrabold text-slate-900 dark:text-white tabular-nums">
                        {mapResult.stats.chapterCount}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-[#090e1a] border border-slate-200/80 dark:border-[#1e2a47] p-3">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Topics</div>
                      <div className="text-xl font-extrabold text-slate-900 dark:text-white tabular-nums">
                        {mapResult.stats.topicCount}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-[#090e1a] border border-slate-200/80 dark:border-[#1e2a47] p-3">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Study Notes</div>
                      <div className="text-xl font-extrabold text-teal-600 dark:text-teal-400 tabular-nums">
                        {mapResult.stats.noteCount}
                      </div>
                    </div>
                  </div>

                  {selectedNode.completionPercentage !== undefined && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-semibold">
                        <span className="text-slate-600 dark:text-slate-300">Overall Mastery</span>
                        <span className="tabular-nums text-slate-900 dark:text-white">
                          {selectedNode.completedCount}/{selectedNode.totalCount} (
                          {selectedNode.completionPercentage}%)
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-violet-600 to-emerald-500 rounded-full"
                          style={{ width: `${selectedNode.completionPercentage}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="rounded-xl bg-slate-50 dark:bg-[#090e1a] border border-slate-200/80 dark:border-[#1e2a47] p-3.5 text-xs text-slate-600 dark:text-slate-300 space-y-1.5 leading-relaxed">
                    <div className="font-bold text-slate-900 dark:text-white">How to explore</div>
                    <p>Click any subject, chapter, topic, or note node to inspect details and update progress.</p>
                    <p>Double-click a branch node or click its <span className="font-mono font-bold">+N</span> handle to unfold topics and linked notes.</p>
                  </div>

                  {selectedNode.children && selectedNode.children.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                        Jump to Branch
                      </div>
                      <div className="space-y-1.5">
                        {selectedNode.children.map(child => (
                          <button
                            key={child.id}
                            type="button"
                            onClick={() => setSelectedNodeId(child.id)}
                            className="w-full px-3 py-2 rounded-xl border border-slate-200/80 dark:border-[#1e2a47] hover:border-violet-500/40 bg-white dark:bg-[#090e1a] flex items-center justify-between gap-2 text-left text-xs transition-colors cursor-pointer"
                          >
                            <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {child.fullTitle}
                            </span>
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Subject or Chapter Node Inspector */}
              {(selectedNode.kind === 'subject' || selectedNode.kind === 'chapter') && (
                <div className="space-y-4">
                  {selectedNode.completionPercentage !== undefined && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-semibold">
                        <span className="text-slate-600 dark:text-slate-300">Completion</span>
                        <span className="tabular-nums text-slate-900 dark:text-white">
                          {selectedNode.completedCount}/{selectedNode.totalCount} (
                          {selectedNode.completionPercentage}%)
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full bg-violet-600 rounded-full"
                          style={{ width: `${selectedNode.completionPercentage}%` }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onStudyTopicWithAi(
                          `Give me a concise conceptual map and exam revision summary for "${selectedNode.fullTitle}" (${selectedNode.subjectName || goalConfig.label}).`,
                          (selectedNode.subjectCategory || goalConfig.primarySubject) as string
                        )
                      }
                      className="flex-1 px-3 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>Ask AI Tutor</span>
                    </button>

                    {selectedNode.kind === 'chapter' && (
                      <button
                        type="button"
                        onClick={() => handleCreateNoteForNode(selectedNode)}
                        className="px-3 py-2 rounded-xl border border-slate-200 dark:border-[#1e2a47] hover:border-teal-500/50 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5 text-teal-500" />
                        <span>Add Note</span>
                      </button>
                    )}
                  </div>

                  {selectedNode.children && selectedNode.children.length > 0 && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
                        <span>Contained Nodes ({selectedNode.children.length})</span>
                        {collapsedIds.has(selectedNode.id) && (
                          <button
                            type="button"
                            onClick={() => toggleCollapseNode(selectedNode.id)}
                            className="text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
                          >
                            Expand on map
                          </button>
                        )}
                      </div>
                      <div className="space-y-1.5 max-h-72 overflow-y-auto pr-0.5">
                        {selectedNode.children.map(child => (
                          <button
                            key={child.id}
                            type="button"
                            onClick={() => {
                              if (collapsedIds.has(selectedNode.id)) {
                                toggleCollapseNode(selectedNode.id);
                              }
                              setSelectedNodeId(child.id);
                            }}
                            className="w-full px-3 py-2 rounded-xl border border-slate-200/80 dark:border-[#1e2a47] hover:border-violet-500/40 bg-slate-50/70 dark:bg-[#090e1a] flex items-center justify-between gap-2 text-left text-xs transition-colors cursor-pointer"
                          >
                            <div className="min-w-0 flex items-center gap-2">
                              <span className="font-mono text-[11px] shrink-0">
                                {child.kind === 'note'
                                  ? '✎'
                                  : child.status
                                  ? TOPIC_STATUS_META[child.status].glyph
                                  : '•'}
                              </span>
                              <span className="font-medium text-slate-800 dark:text-slate-100 truncate">
                                {child.fullTitle}
                              </span>
                            </div>
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Topic Node Inspector */}
              {selectedNode.kind === 'topic' && selectedNode.topic && (
                <div className="space-y-4">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Chapter: <strong className="text-slate-800 dark:text-slate-200">{selectedNode.chapterName}</strong>
                  </div>

                  {/* Interactive 4-State Mastery Updater */}
                  <div className="space-y-2">
                    <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                      Topic Mastery Status
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        ['not_started', 'in_progress', 'completed', 'needs_revision'] as TopicStatus[]
                      ).map(st => {
                        const meta = TOPIC_STATUS_META[st];
                        const Icon = meta.icon;
                        const active = selectedNode.topic!.status === st;
                        return (
                          <button
                            key={st}
                            type="button"
                            onClick={() => onUpdateTopicStatus(selectedNode.topic!.id, st)}
                            aria-pressed={active}
                            className={`px-2.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                              active
                                ? meta.btnActive
                                : 'border-slate-200 dark:border-[#1e2a47] text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span>{meta.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Linked Resources Summary */}
                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300 pt-1">
                    <span className="inline-flex items-center gap-1">
                      <FileText className="w-3.5 h-3.5 text-teal-500" />
                      <span>
                        {selectedNode.topic.hasLinkedNote ? 'Notes linked' : 'No linked notes yet'}
                      </span>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Layers className="w-3.5 h-3.5 text-emerald-500" />
                      <span>
                        {selectedNode.topic.hasLinkedFlashcard ? 'Flashcards ready' : '0 flashcards'}
                      </span>
                    </span>
                    {selectedNode.topic.hasLinkedMockTest && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1">
                          <Award className="w-3.5 h-3.5 text-amber-500" />
                          <span>Mock logged</span>
                        </span>
                      </>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="space-y-2 pt-2 border-t border-slate-200/80 dark:border-[#1e2a47]">
                    <button
                      type="button"
                      onClick={() =>
                        onStudyTopicWithAi(
                          `Teach me "${selectedNode.fullTitle}" from ${selectedNode.chapterName} (${selectedNode.subjectName}, ${goalConfig.label}). Break down key concepts, diagrams/formulas, and 2 practice questions.`,
                          (selectedNode.subjectCategory || goalConfig.primarySubject) as string
                        )
                      }
                      className="w-full px-3.5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <MessageSquare className="w-4 h-4" />
                      <span>Study Topic with AI Tutor</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCreateNoteForNode(selectedNode)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-[#1e2a47] hover:border-teal-500/40 text-xs font-semibold text-slate-800 dark:text-slate-100 flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <Plus className="w-4 h-4 text-teal-500" />
                      <span>Create Linked Study Note</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onNavigate('generator')}
                      className="w-full px-3.5 py-2 rounded-xl border border-slate-200 dark:border-[#1e2a47] hover:border-violet-500/40 text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-violet-500" />
                      <span>Generate Study Pack</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Note or Subconcept Node Inspector */}
              {(selectedNode.kind === 'note' || selectedNode.kind === 'subconcept') &&
                selectedNode.note && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>{selectedNode.note.subject}</span>
                      <span aria-hidden="true">·</span>
                      <span>{selectedNode.readingMinutes || 1} min read</span>
                      {selectedNode.wordCount !== undefined && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{selectedNode.wordCount} words</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{new Date(selectedNode.note.createdAt).toLocaleDateString()}</span>
                    </div>

                    {selectedNode.kind === 'subconcept' && selectedNode.subconceptSnippet && (
                      <div className="rounded-xl bg-slate-50 dark:bg-[#090e1a] border border-slate-200/80 dark:border-[#1e2a47] p-3 text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                        {selectedNode.subconceptSnippet}
                      </div>
                    )}

                    {selectedNode.note.tags && selectedNode.note.tags.length > 0 && (
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        Tags:{' '}
                        <span className="text-slate-700 dark:text-slate-200 font-medium">
                          {selectedNode.note.tags.map(t => `#${t}`).join(' · ')}
                        </span>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => onNavigate('notes')}
                        className="flex-1 px-3 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <BookOpen className="w-3.5 h-3.5" />
                        <span>Open in Study Notes</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onStudyTopicWithAi(
                            `Quiz me with 3 quick conceptual questions based on my note "${selectedNode.note!.title}":\n\n${selectedNode.note!.content.slice(0, 1200)}`,
                            selectedNode.note!.subject
                          )
                        }
                        className="px-3 py-2 rounded-xl border border-slate-200 dark:border-[#1e2a47] hover:border-violet-500/40 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5 text-violet-500" />
                        <span>Quiz Me</span>
                      </button>
                    </div>

                    {/* Note Markdown Preview */}
                    <div className="pt-3 border-t border-slate-200/80 dark:border-[#1e2a47] space-y-2">
                      <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                        Note Preview
                      </div>
                      <div className="rounded-xl bg-slate-50/70 dark:bg-[#090e1a] border border-slate-200/80 dark:border-[#1e2a47] p-3.5 max-h-80 overflow-y-auto text-xs">
                        <MarkdownRenderer content={selectedNode.note.content} />
                      </div>
                    </div>
                  </div>
                )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
