package com.gramseva.controller;

import com.gramseva.dto.StatusUpdateRequest;
import com.gramseva.entity.Complaint;
import com.gramseva.service.ComplaintService;
import jakarta.validation.Valid;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.*;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/admin/complaints")
public class AdminComplaintController {
    private final ComplaintService complaintService;

    public AdminComplaintController(ComplaintService complaintService) {
        this.complaintService = complaintService;
    }

    @GetMapping
    public Map<String, Object> listComplaints(
        @RequestParam(required = false) String search,
        @RequestParam(required = false) String category,
        @RequestParam(required = false) String priority,
        @RequestParam(required = false) String village,
        @RequestParam(required = false) String status
    ) {
        List<Map<String, Object>> items = complaintService
            .filterComplaints(search, category, priority, village, status)
            .stream()
            .map(this::toAdminMap)
            .toList();

        return Map.of("complaints", items, "stats", complaintService.computeStats());
    }

    @GetMapping("/{complaintId}")
    public Map<String, Object> getComplaintDetail(@PathVariable String complaintId) {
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
        return Map.of("complaint", toAdminMap(c), "history", history);
    }

    @PatchMapping("/{complaintId}")
    public Map<String, Object> updateComplaint(
        @PathVariable String complaintId,
        @Valid @RequestBody StatusUpdateRequest req,
        Authentication auth
    ) {
        String adminName = auth != null && auth.getCredentials() != null
            ? auth.getCredentials().toString()
            : "Panchayat Administrator";
        Complaint updated = complaintService.updateComplaintStatus(complaintId, req, adminName);
        return Map.of(
            "message", "Complaint updated successfully.",
            "complaintId", updated.getComplaintId(),
            "status", updated.getStatus()
        );
    }

    @DeleteMapping("/{complaintId}")
    public Map<String, Object> deleteComplaint(@PathVariable String complaintId) {
        complaintService.deleteComplaint(complaintId);
        return Map.of("message", "Complaint deleted successfully.", "complaintId", complaintId);
    }

    private Map<String, Object> toAdminMap(Complaint c) {
        Map<String, Object> map = new HashMap<>();
        map.put("complaintId", c.getComplaintId());
        map.put("title", c.getTitle());
        map.put("description", c.getDescription());
        map.put("category", c.getCategory());
        map.put("priority", c.getPriority());
        map.put("location", c.getLocation());
        map.put("villageName", c.getVillageName());
        map.put("imagePath", c.getImagePath());
        map.put("assignedDepartment", c.getAssignedDepartment());
        map.put("status", c.getStatus());
        map.put("createdAt", c.getCreatedAt());
        map.put("updatedAt", c.getUpdatedAt());
        map.put("citizenName", c.getCitizen().getFullName());
        map.put("citizenEmail", c.getCitizen().getEmail());
        map.put("citizenMobile", c.getCitizen().getMobileNumber());
        return map;
    }
}
