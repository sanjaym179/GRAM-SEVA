package com.gramseva.controller;

import com.gramseva.dto.DashboardStatsDto;
import com.gramseva.entity.Complaint;
import com.gramseva.service.ComplaintService;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api")
public class PublicComplaintController {
    private final ComplaintService complaintService;

    public PublicComplaintController(ComplaintService complaintService) {
        this.complaintService = complaintService;
    }

    @GetMapping("/health")
    public Map<String, String> health() {
        return Map.of("status", "ok", "service", "gram-seva-spring-api");
    }

    @GetMapping("/stats")
    public DashboardStatsDto stats() {
        return complaintService.computeStats();
    }

    @GetMapping("/complaints/recent")
    public Map<String, Object> recentComplaints() {
        List<Map<String, Object>> list = complaintService.getRecentComplaints().stream()
            .map(this::toPublicMap)
            .toList();
        return Map.of("complaints", list);
    }

    @GetMapping("/complaints/track/{complaintId}")
    public Map<String, Object> trackComplaint(@PathVariable String complaintId) {
        Complaint c = complaintService.getComplaintOrThrow(complaintId);
        List<Map<String, Object>> history = c.getHistory().stream().map(h -> {
            Map<String, Object> map = new HashMap<>();
            map.put("historyId", h.getHistoryId());
            map.put("previousStatus", h.getPreviousStatus());
            map.put("newStatus", h.getNewStatus());
            map.put("adminRemarks", h.getAdminRemarks());
            map.put("updatedBy", h.getUpdatedBy());
            map.put("updatedAt", h.getUpdatedAt());
            return map;
        }).toList();

        Map<String, Object> detail = toPublicMap(c);
        String latestRemarks = history.isEmpty() ? null : (String) history.get(history.size() - 1).get("adminRemarks");
        detail.put("latestRemarks", latestRemarks);

        return Map.of("complaint", detail, "history", history);
    }

    @PostMapping("/complaints")
    public ResponseEntity<Map<String, Object>> submitComplaint(
        @RequestParam String title,
        @RequestParam String description,
        @RequestParam String category,
        @RequestParam String priority,
        @RequestParam String location,
        @RequestParam String fullName,
        @RequestParam String email,
        @RequestParam String mobileNumber,
        @RequestParam String villageName,
        @RequestParam(required = false) MultipartFile image
    ) {
        Complaint created = complaintService.submitComplaint(
            title, description, category, priority, location,
            fullName, email, mobileNumber, villageName, image
        );
        Map<String, Object> body = new HashMap<>();
        body.put("message", "Your complaint has been registered successfully.");
        body.put("complaintId", created.getComplaintId());
        body.put("status", created.getStatus());
        body.put("createdAt", created.getCreatedAt());
        body.put("imagePath", created.getImagePath());
        return ResponseEntity.status(HttpStatus.CREATED).body(body);
    }

    private Map<String, Object> toPublicMap(Complaint c) {
        Map<String, Object> map = new HashMap<>();
        map.put("complaintId", c.getComplaintId());
        map.put("title", c.getTitle());
        map.put("description", c.getDescription());
        map.put("category", c.getCategory());
        map.put("priority", c.getPriority());
        map.put("location", c.getLocation());
        map.put("villageName", c.getVillageName());
        map.put("imagePath", c.getImagePath());
        map.put("assignedDepartment", c.getAssignedDepartment() != null ? c.getAssignedDepartment() : "Pending Assignment");
        map.put("status", c.getStatus());
        map.put("createdAt", c.getCreatedAt());
        map.put("updatedAt", c.getUpdatedAt());
        map.put("citizenName", c.getCitizen().getFullName());
        return map;
    }
}
