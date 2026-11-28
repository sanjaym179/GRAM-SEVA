package com.gramseva.service;

import com.gramseva.dto.DashboardStatsDto;
import com.gramseva.dto.StatusUpdateRequest;
import com.gramseva.entity.Complaint;
import com.gramseva.entity.ComplaintHistory;
import com.gramseva.entity.User;
import com.gramseva.exception.ResourceNotFoundException;
import com.gramseva.repository.ComplaintHistoryRepository;
import com.gramseva.repository.ComplaintRepository;
import com.gramseva.repository.UserRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.time.Duration;
import java.time.Instant;
import java.time.Year;
import java.util.*;

@Service
public class ComplaintService {
    private static final List<String> VALID_CATEGORIES = List.of(
        "Road Problems", "Drainage Problems", "Water Supply", "Street Lights",
        "Waste Management", "Sanitation", "Electricity", "Public Safety",
        "Environmental Issues", "Other"
    );
    private static final List<String> VALID_PRIORITIES = List.of("Low", "Medium", "High", "Critical");
    private static final List<String> VALID_STATUSES = List.of(
        "Submitted", "Under Review", "Assigned", "In Progress", "Resolved", "Rejected"
    );

    private final ComplaintRepository complaintRepository;
    private final ComplaintHistoryRepository historyRepository;
    private final UserRepository userRepository;
    private final FileStorageService fileStorageService;

    public ComplaintService(
        ComplaintRepository complaintRepository,
        ComplaintHistoryRepository historyRepository,
        UserRepository userRepository,
        FileStorageService fileStorageService
    ) {
        this.complaintRepository = complaintRepository;
        this.historyRepository = historyRepository;
        this.userRepository = userRepository;
        this.fileStorageService = fileStorageService;
    }

    @Transactional
    public Complaint submitComplaint(
        String title, String description, String category, String priority,
        String location, String fullName, String email, String mobileNumber,
        String villageName, MultipartFile image
    ) {
        if (!VALID_CATEGORIES.contains(category)) {
            throw new IllegalArgumentException("Invalid complaint category.");
        }
        if (!VALID_PRIORITIES.contains(priority)) {
            throw new IllegalArgumentException("Invalid priority level.");
        }

        String normalizedEmail = email.trim().toLowerCase();
        User citizen = userRepository.findByEmailIgnoreCase(normalizedEmail).orElseGet(User::new);
        citizen.setFullName(fullName.trim());
        citizen.setEmail(normalizedEmail);
        citizen.setMobileNumber(mobileNumber.trim());
        if (citizen.getUserId() == null) {
            citizen.setPassword("CITIZEN_NO_LOGIN");
            citizen.setRole("CITIZEN");
        }
        citizen = userRepository.save(citizen);

        String imagePath = fileStorageService.storeImage(image);
        String complaintId = generateNextComplaintId();

        Complaint complaint = new Complaint();
        complaint.setComplaintId(complaintId);
        complaint.setTitle(title.trim());
        complaint.setDescription(description.trim());
        complaint.setCategory(category);
        complaint.setPriority(priority);
        complaint.setLocation(location.trim());
        complaint.setVillageName(villageName.trim());
        complaint.setImagePath(imagePath);
        complaint.setCitizen(citizen);
        complaint.setStatus("Submitted");
        complaint.setCreatedAt(Instant.now());
        complaint.setUpdatedAt(Instant.now());

        complaintRepository.save(complaint);

        ComplaintHistory initial = new ComplaintHistory();
        initial.setComplaint(complaint);
        initial.setPreviousStatus(null);
        initial.setNewStatus("Submitted");
        initial.setAdminRemarks("Complaint submitted and awaiting initial Panchayat review.");
        initial.setUpdatedBy("Citizen Portal");
        initial.setUpdatedAt(Instant.now());
        historyRepository.save(initial);

        return complaint;
    }

    public Complaint getComplaintOrThrow(String complaintId) {
        return complaintRepository.findById(complaintId.trim().toUpperCase())
            .orElseThrow(() -> new ResourceNotFoundException("No complaint found matching ID " + complaintId));
    }

    public List<Complaint> getRecentComplaints() {
        return complaintRepository.findTop6ByOrderByCreatedAtDesc();
    }

    public List<Complaint> filterComplaints(String search, String category, String priority, String village, String status) {
        return complaintRepository.searchAndFilter(
            blankToNull(search),
            allOrBlankToNull(category),
            allOrBlankToNull(priority),
            allOrBlankToNull(village),
            allOrBlankToNull(status)
        );
    }

    @Transactional
    public Complaint updateComplaintStatus(String complaintId, StatusUpdateRequest req, String adminName) {
        if (!VALID_STATUSES.contains(req.status())) {
            throw new IllegalArgumentException("Invalid complaint status.");
        }
        Complaint complaint = getComplaintOrThrow(complaintId);
        String previousStatus = complaint.getStatus();

        complaint.setStatus(req.status());
        complaint.setAssignedDepartment(blankToNull(req.assignedDepartment()));
        complaint.setUpdatedAt(Instant.now());
        complaintRepository.save(complaint);

        ComplaintHistory entry = new ComplaintHistory();
        entry.setComplaint(complaint);
        entry.setPreviousStatus(previousStatus);
        entry.setNewStatus(req.status());
        entry.setAdminRemarks(
            req.adminRemarks() != null && !req.adminRemarks().isBlank()
                ? req.adminRemarks().trim()
                : "Status updated to " + req.status()
        );
        entry.setUpdatedBy(adminName != null ? adminName : "Panchayat Administrator");
        entry.setUpdatedAt(Instant.now());
        historyRepository.save(entry);

        return complaint;
    }

    @Transactional
    public void deleteComplaint(String complaintId) {
        Complaint complaint = getComplaintOrThrow(complaintId);
        String img = complaint.getImagePath();
        complaintRepository.delete(complaint);
        fileStorageService.deleteIfLocalUpload(img);
    }

    public DashboardStatsDto computeStats() {
        List<Complaint> all = complaintRepository.findAll();
        long total = all.size();
        long resolved = 0, inProgress = 0, pending = 0, rejected = 0;
        long hoursSum = 0, resolvedTimed = 0;

        Map<String, Long> categoryCounts = new LinkedHashMap<>();
        VALID_CATEGORIES.forEach(c -> categoryCounts.put(c, 0L));
        Map<String, Long> statusCounts = new LinkedHashMap<>();
        VALID_STATUSES.forEach(s -> statusCounts.put(s, 0L));
        Set<String> villages = new TreeSet<>();

        for (Complaint c : all) {
            switch (c.getStatus()) {
                case "Resolved" -> {
                    resolved++;
                    long hrs = Math.max(1, Duration.between(c.getCreatedAt(), c.getUpdatedAt()).toHours());
                    hoursSum += hrs;
                    resolvedTimed++;
                }
                case "In Progress" -> inProgress++;
                case "Rejected" -> rejected++;
                default -> pending++;
            }
            categoryCounts.computeIfPresent(c.getCategory(), (k, v) -> v + 1);
            statusCounts.computeIfPresent(c.getStatus(), (k, v) -> v + 1);
            if (c.getVillageName() != null && !c.getVillageName().isBlank()) {
                villages.add(c.getVillageName());
            }
        }

        long avgHours = resolvedTimed > 0 ? Math.round((double) hoursSum / resolvedTimed) : 0;
        String avgDisplay = resolvedTimed == 0 ? "N/A"
            : avgHours < 24 ? avgHours + " hrs"
            : String.format(Locale.US, "%.1f days", avgHours / 24.0).replace(".0 ", " ");

        List<Map<String, Object>> catList = categoryCounts.entrySet().stream()
            .map(e -> Map.<String, Object>of("category", e.getKey(), "count", e.getValue()))
            .toList();
        List<Map<String, Object>> stList = statusCounts.entrySet().stream()
            .map(e -> Map.<String, Object>of("status", e.getKey(), "count", e.getValue()))
            .toList();

        return new DashboardStatsDto(
            total, resolved, inProgress, pending, rejected,
            avgHours, avgDisplay, catList, stList, new ArrayList<>(villages)
        );
    }

    private String generateNextComplaintId() {
        String prefix = "GS-" + Year.now().getValue() + "-";
        int maxSeq = complaintRepository.findAll().stream()
            .map(Complaint::getComplaintId)
            .filter(id -> id.startsWith(prefix))
            .mapToInt(id -> {
                try {
                    return Integer.parseInt(id.substring(prefix.length()));
                } catch (NumberFormatException e) {
                    return 0;
                }
            })
            .max()
            .orElse(0);
        return prefix + String.format("%04d", maxSeq + 1);
    }

    private static String blankToNull(String val) {
        return (val == null || val.isBlank()) ? null : val.trim();
    }

    private static String allOrBlankToNull(String val) {
        return (val == null || val.isBlank() || "ALL".equalsIgnoreCase(val.trim())) ? null : val.trim();
    }
}
