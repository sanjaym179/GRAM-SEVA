package com.gramseva.dto;

import java.util.List;
import java.util.Map;

public record DashboardStatsDto(
    long totalReports,
    long resolvedIssues,
    long inProgressIssues,
    long pendingIssues,
    long rejectedIssues,
    long avgResolutionHours,
    String avgResolutionDisplay,
    List<Map<String, Object>> categoryBreakdown,
    List<Map<String, Object>> statusBreakdown,
    List<String> villages
) {}
